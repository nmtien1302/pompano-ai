// POMPANO AI - firmware node cam bien cho ao/long nuoi ca chim vay vang
//
// Phan cung: ESP32 + DS18B20 + module pH qua ADS1115 + MicroSD + nguon LM2596.
// Chuc nang:
//   - Doc nhiet do (khong chan), pH (ADS1115 16-bit, loc trung vi, bu nhiet).
//   - Uoc tinh oxy hoa tan bang mo hinh huan luyen tu du lieu gia lap (model_params.h).
//   - Tu hoc duong nen rieng cua ao (EWMA ~24 gio, luu flash) + phat hien bat thuong Mahalanobis.
//   - Gui JSON ve /api/telemetry moi 2 s; ghi nhat ky CSV theo ngay len the nho (ho so VietGAP).
//   - Watchdog, tu ket noi lai Wi-Fi, dong bo gio NTP, lenh hieu chuan qua Serial.
//
// Thu vien (Library Manager): OneWire, DallasTemperature, Adafruit ADS1X15.
// Board: ESP32 Dev Module (Arduino core 2.x hoac 3.x). Cau truc PlatformIO: src/ + include/.

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <Preferences.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <Adafruit_ADS1X15.h>
#include <esp_task_wdt.h>
#include <esp_arduino_version.h>
#include <time.h>
#include <math.h>

#include "config.h"
#include "model_params.h"

// ============================================================================
// Kieu du lieu
// ============================================================================
enum Level : uint8_t { LV_NORMAL = 0, LV_WARNING = 1, LV_DANGER = 2, LV_FAULT = 3 };
static const char* LEVEL_NAME[] = { "normal", "warning", "danger", "fault" };

struct Sample {
  float temp = NAN;
  float ph = NAN;
  float phVoltage = NAN;
  float oxygen = NAN;
  bool doMeasured = false;
  float anomaly = 0;          // khoang cach Mahalanobis
  bool anomalous = false;
  Level level = LV_NORMAL;
  char reason[48] = "";
};

struct PhCalibration {
  float v1, p1, v2, p2;       // hai diem (dien ap, pH chuan)
  float tempC;                // nhiet do luc hieu chuan
  bool custom;
};

struct Learning {
  float tBase = NAN, pBase = NAN;   // duong nen tu hoc
  uint32_t minutes = 0;             // so phut da hoc
};

// ============================================================================
// Bien toan cuc
// ============================================================================
OneWire oneWire(PIN_DS18B20);
DallasTemperature ds(&oneWire);
Adafruit_ADS1115 ads;
Preferences prefs;

bool adsReady = false, sdReady = false, timeSynced = false, tempPending = false;
float lastTemp = NAN;
uint8_t tempFailCount = 0;
PhCalibration cal;
Learning learn;

uint32_t seq = 0, lastSend = 0, lastWifiTry = 0, lastMinute = 0, lastSave = 0, sentOk = 0, sentFail = 0;
int lastHttp = 0;

// Trung binh theo phut de tinh toc do thay doi (giong du lieu huan luyen)
float minTempSum = 0, minPhSum = 0; uint16_t minCount = 0;
float histT[MODEL_SLOPE_WINDOW_MIN], histP[MODEL_SLOPE_WINDOW_MIN];
uint8_t histLen = 0, histHead = 0;
float slopeT = 0, slopeP = 0;

Sample current;

#if SIMULATION
// Wokwi is deterministic: no unsafe readings are generated until a user
// explicitly selects a scenario. The physical ESP32 branch is unchanged.
struct ManualSimulation {
  float ph = 7.80f;
  float temp = 28.00f;
  float oxygen = 6.20f;
  bool mute = false;  // simulate loss of telemetry
  bool fault = false; // simulate a faulty sensor, without sending bogus JSON
  char name[24] = "safe";
};
ManualSimulation manualSim;

static bool setManualScenario(const char* name, float ph = 7.8f, float temp = 28.0f, float oxygen = 6.2f) {
  ManualSimulation next;
  if (!strcmp(name, "safe") || !strcmp(name, "recovery") || !strcmp(name, "learning")) {}
  else if (!strcmp(name, "ph-low")) next.ph = 6.18f;
  else if (!strcmp(name, "ph-high")) next.ph = 9.30f;
  else if (!strcmp(name, "hot")) next.temp = 35.0f;
  else if (!strcmp(name, "cold")) next.temp = 22.0f;
  else if (!strcmp(name, "oxygen")) next.oxygen = 3.20f;
  else if (!strcmp(name, "combined")) { next.ph = 9.30f; next.temp = 35.0f; next.oxygen = 3.20f; }
  else if (!strcmp(name, "offline")) next.mute = true;
  else if (!strcmp(name, "invalid")) next.fault = true;
  else if (!strcmp(name, "custom")) {
    if (!isfinite(ph) || !isfinite(temp) || !isfinite(oxygen) ||
        ph < 0 || ph > 14 || temp < -5 || temp > 60 || oxygen < 0 || oxygen > 20) return false;
    next.ph = ph; next.temp = temp; next.oxygen = oxygen;
  }
  else return false;
  strlcpy(next.name, name, sizeof(next.name));
  manualSim = next;
  Serial.printf("[SIM] %s: pH %.2f, T %.1f C, DO %.2f mg/L%s%s\n", name,
    next.ph, next.temp, next.oxygen, next.mute ? " | offline" : "", next.fault ? " | fault" : "");
  return true;
}
#endif

// ============================================================================
// Tien ich
// ============================================================================
static float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

static void setLeds(Level lv, bool learning) {
  digitalWrite(PIN_LED_GREEN,  lv == LV_NORMAL && !learning);
  digitalWrite(PIN_LED_YELLOW, lv == LV_WARNING || (lv == LV_NORMAL && learning));
  digitalWrite(PIN_LED_RED,    lv >= LV_DANGER);
}

static bool localTime(struct tm& t) {
  if (!timeSynced) return false;
  time_t now = time(nullptr);
  localtime_r(&now, &t);
  return t.tm_year > 120;
}

static void watchdogInit() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = { .timeout_ms = WATCHDOG_S * 1000, .idle_core_mask = 0, .trigger_panic = true };
  if (esp_task_wdt_reconfigure(&cfg) != ESP_OK) esp_task_wdt_init(&cfg);
#else
  esp_task_wdt_init(WATCHDOG_S, true);
#endif
  esp_task_wdt_add(NULL);
}

// ============================================================================
// Luu tru flash: hieu chuan pH + duong nen tu hoc
// ============================================================================
static void loadCalibration() {
  prefs.begin("pompano", true);
  cal.custom = prefs.getBool("calOk", false);
  if (cal.custom) {
    cal.v1 = prefs.getFloat("v1"); cal.p1 = prefs.getFloat("p1");
    cal.v2 = prefs.getFloat("v2"); cal.p2 = prefs.getFloat("p2");
    cal.tempC = prefs.getFloat("calT", 25);
  }
  learn.tBase = prefs.getFloat("tBase", NAN);
  learn.pBase = prefs.getFloat("pBase", NAN);
  learn.minutes = prefs.getUInt("learnMin", 0);
  prefs.end();
  if (!cal.custom) {
    cal = { PH_DEFAULT_V7, 7.0f, PH_DEFAULT_V7 - 3.0f * PH_DEFAULT_SLOPE, 4.0f, 25.0f, false };  // pH4 ~3.04 V
  }
}

static void saveCalibration() {
  prefs.begin("pompano", false);
  prefs.putBool("calOk", cal.custom);
  prefs.putFloat("v1", cal.v1); prefs.putFloat("p1", cal.p1);
  prefs.putFloat("v2", cal.v2); prefs.putFloat("p2", cal.p2);
  prefs.putFloat("calT", cal.tempC);
  prefs.end();
}

static void saveLearning() {
  prefs.begin("pompano", false);
  prefs.putFloat("tBase", learn.tBase);
  prefs.putFloat("pBase", learn.pBase);
  prefs.putUInt("learnMin", learn.minutes);
  prefs.end();
}

// ============================================================================
// Cam bien
// ============================================================================
// Nhiet do: yeu cau chuyen doi o chu ky truoc, doc ket qua o chu ky nay (khong chan 750 ms).
static float readTemperature() {
  float t = NAN;
  if (tempPending) {
    float raw = ds.getTempCByIndex(0);
    bool bad = raw == DEVICE_DISCONNECTED_C || raw < -5 || raw > 60 || (raw == 85.0f && isnan(lastTemp));
    if (!bad) { t = raw; lastTemp = raw; tempFailCount = 0; }
    else tempFailCount++;
  }
  ds.requestTemperatures();
  tempPending = true;
  // Cho phep 1-2 lan doc hong le te (nhieu duong day dai) truoc khi bao loi.
  if (isnan(t) && tempFailCount < 3) t = lastTemp;
  return t;
}

// Dien ap dau ra module pH: loc trung vi 9 mau, lay trung binh 5 mau giua.
static float readPhVoltage() {
  float s[9];
  for (int i = 0; i < 9; i++) {
#if SIMULATION
    // Bien tro 0-3.3 V -> dien ap module pH that (2.68 V ~ pH 6 ... 1.96 V ~ pH 10),
    // sau do di qua dung duong hieu chuan + bu nhiet nhu mach that.
    float pot = clampf(analogReadMilliVolts(PIN_SIM_PH_POT) / 3300.0f, 0, 1);
    s[i] = PH_DEFAULT_V7 - PH_DEFAULT_SLOPE - pot * 4.0f * -PH_DEFAULT_SLOPE;
    delay(2);
#else
    if (!adsReady) return NAN;
    s[i] = ads.computeVolts(ads.readADC_SingleEnded(ADS_CH_PH));
#endif
  }
  for (int i = 1; i < 9; i++) { float k = s[i]; int j = i - 1; while (j >= 0 && s[j] > k) { s[j + 1] = s[j]; j--; } s[j + 1] = k; }
  return (s[2] + s[3] + s[4] + s[5] + s[6]) / 5.0f;
}

// pH tu dien ap, bu nhiet theo phuong trinh Nernst (do doc ti le voi nhiet do tuyet doi).
static float voltageToPh(float v, float tempC) {
  if (isnan(v)) return NAN;
  float slope = (cal.v2 - cal.v1) / (cal.p2 - cal.p1);          // V/pH tai nhiet do hieu chuan
  if (!isnan(tempC)) slope *= (tempC + 273.15f) / (cal.tempC + 273.15f);
  if (fabsf(slope) < 1e-4f) return NAN;
  return cal.p1 + (v - cal.v1) / slope;
}

static float doSaturation(float t) {
  float fresh = 14.62f - 0.3898f * t + 0.006969f * t * t - 0.00005897f * t * t * t;
  return fresh * (1.0f - 0.0053f * SALINITY_PPT);
}

// Oxy hoa tan: dau do that (neu lap) hoac mo hinh uoc tinh.
static float readOxygen(float t, float ph, bool& measured) {
#if HAS_DO_SENSOR && !SIMULATION
  if (adsReady) {
    measured = true;
    float v = ads.computeVolts(ads.readADC_SingleEnded(ADS_CH_DO));
    return clampf(v / DO_SAT_VOLTAGE * doSaturation(t), 0, 20);
  }
#endif
  measured = false;
  struct tm tm;
  float hour = localTime(tm) ? tm.tm_hour + tm.tm_min / 60.0f : 12.0f;
  float a = 2.0f * PI * hour / 24.0f;
  float f[6] = { 1.0f, ph - 8.0f, sinf(a), cosf(a), (ph - 8.0f) * sinf(a), t - 28.0f };
  float ratio = 0;
  for (int i = 0; i < 6; i++) ratio += DO_W[i] * f[i];
  return clampf(clampf(ratio, 0.05f, 1.4f) * doSaturation(t), 0, 20);
}

// ============================================================================
// Hoc tai cho + phat hien bat thuong
// ============================================================================
static float slopePerHour(const float* h) {
  // h la bo dem vong, histLen == MODEL_SLOPE_WINDOW_MIN; x = 0..n-1 phut -> gio
  const int n = MODEL_SLOPE_WINDOW_MIN;
  float mx = (n - 1) / 2.0f, my = 0;
  for (int i = 0; i < n; i++) my += h[(histHead + i) % n];
  my /= n;
  float num = 0, den = 0;
  for (int i = 0; i < n; i++) { float dx = i - mx; num += dx * (h[(histHead + i) % n] - my); den += dx * dx; }
  return den > 0 ? (num / den) * 60.0f : 0;
}

static void onMinute(float tAvg, float pAvg) {
  histT[histHead] = tAvg; histP[histHead] = pAvg;
  histHead = (histHead + 1) % MODEL_SLOPE_WINDOW_MIN;
  if (histLen < MODEL_SLOPE_WINDOW_MIN) histLen++;
  if (histLen == MODEL_SLOPE_WINDOW_MIN) { slopeT = slopePerHour(histT); slopeP = slopePerHour(histP); }

  if (isnan(learn.tBase) || isnan(learn.pBase)) { learn.tBase = tAvg; learn.pBase = pAvg; }
  // Khong hoc tu du lieu dang bat thuong de su co khong thanh "binh thuong moi".
  if (!current.anomalous || learn.minutes < LEARNING_WARMUP_MIN) {
    const float alpha = 1.0f / MODEL_BASELINE_TAU_MIN;
    learn.tBase += alpha * (tAvg - learn.tBase);
    learn.pBase += alpha * (pAvg - learn.pBase);
    learn.minutes++;
  }
}

static float mahalanobis(float t, float ph) {
  if (isnan(learn.tBase)) return 0;
  float x[4] = { t - learn.tBase - AN_MU[0], ph - learn.pBase - AN_MU[1], slopeT - AN_MU[2], slopeP - AN_MU[3] };
  float d = 0;
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) d += x[i] * AN_INV[i][j] * x[j];
  return sqrtf(fmaxf(d, 0));
}

static void evaluate(Sample& s) {
  s.level = LV_NORMAL; s.reason[0] = 0;
  auto bump = [&](Level lv, const char* why) { if (lv > s.level) { s.level = lv; strlcpy(s.reason, why, sizeof(s.reason)); } };

  if (isnan(s.temp)) bump(LV_FAULT, "loi cam bien nhiet do");
  if (isnan(s.ph) || s.ph < 0 || s.ph > 14) bump(LV_FAULT, "loi cam bien pH");
  if (s.level == LV_FAULT) return;

  if (s.ph < PH_DANGER_MIN || s.ph > PH_DANGER_MAX) bump(LV_DANGER, "pH nguy hiem");
  else if (s.ph < PH_MIN || s.ph > PH_MAX) bump(LV_WARNING, "pH ngoai nguong");
  if (s.temp < T_DANGER_MIN || s.temp > T_DANGER_MAX) bump(LV_DANGER, "nhiet do nguy hiem");
  else if (s.temp < T_MIN || s.temp > T_MAX) bump(LV_WARNING, "nhiet do ngoai nguong");
  // DO uoc tinh chi dung de canh bao som, khong ket luan nguy hiem.
  if (s.oxygen < DO_DANGER_MIN) bump(s.doMeasured ? LV_DANGER : LV_WARNING, "oxy thap");
  else if (s.oxygen < DO_MIN) bump(LV_WARNING, "oxy duoi muc toi thieu");

#if SIMULATION
  // Manual demo: historical calibration/learning must not cause surprise alarms.
  s.anomaly = 0;
  s.anomalous = false;
#else
  bool ready = learn.minutes >= LEARNING_WARMUP_MIN && histLen == MODEL_SLOPE_WINDOW_MIN;
  s.anomaly = ready ? mahalanobis(s.temp, s.ph) : 0;
  s.anomalous = ready && s.anomaly > AN_THRESHOLD;
  if (s.anomalous) bump(LV_WARNING, "bien dong bat thuong");
#endif
}

// ============================================================================
// Ket noi
// ============================================================================
static void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (lastWifiTry && millis() - lastWifiTry < WIFI_RETRY_MS) return;
  lastWifiTry = millis();
  Serial.printf("[WiFi] ket noi %s...\n", WIFI_SSID);
  WiFi.disconnect();
  if (WIFI_CHANNEL > 0) WiFi.begin(WIFI_SSID, WIFI_PASSWORD, WIFI_CHANNEL);
  else WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

static void onWifiEvent(WiFiEvent_t event) {
  if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.printf("[WiFi] OK %s, RSSI %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    configTzTime(TZ_INFO, "pool.ntp.org", "time.google.com");
  }
}

static bool postSample(const Sample& s) {
  char body[320];
  const char* telemetryDevice = DEVICE_ID;
#if SIMULATION
  char simDevice[32];
  snprintf(simDevice, sizeof(simDevice), "SIM-%s", POND_ID);
  telemetryDevice = simDevice;
#endif
  snprintf(body, sizeof(body),
    "{\"deviceId\":\"%s\",\"pondId\":\"%s\",\"ph\":%.2f,\"temp\":%.2f,\"oxygen\":%.2f,"
    "\"simulated\":%s,\"doSource\":\"%s\",\"state\":\"%s\",\"anomaly\":%.2f,\"learning\":%s,"
    "\"seq\":%lu,\"rssi\":%d,\"uptime\":%lu,\"fw\":\"%s\"}",
    telemetryDevice, POND_ID, s.ph, s.temp, s.oxygen,
    SIMULATION ? "true" : "false",
    s.doMeasured ? "sensor" : "model", LEVEL_NAME[s.level], s.anomaly,
    SIMULATION ? "false" : (learn.minutes < LEARNING_WARMUP_MIN ? "true" : "false"),
    (unsigned long)seq, WiFi.RSSI(), (unsigned long)(millis() / 1000), FW_VERSION);
#if SIMULATION
  // Cau noi Wokwi: scripts/wokwi-bridge.mjs doc dong nay qua cong Serial ao va gui len dashboard.
  Serial.printf("TLM %s\n", body);
  lastHttp = 200; // One single path: firmware Serial -> Wokwi Bridge -> telemetry HTTP.
  return true;    // Prevent double-ingestion by firmware HTTP + serial bridge.
#endif
  if (WiFi.status() != WL_CONNECTED) { lastHttp = -1; return false; }

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  if (!http.begin(SERVER_URL)) { lastHttp = -2; return false; }
  http.addHeader("Content-Type", "application/json");
  if (strlen(DEVICE_TOKEN)) http.addHeader("x-device-key", DEVICE_TOKEN);
  lastHttp = http.POST((uint8_t*)body, strlen(body));
  http.end();
  return lastHttp >= 200 && lastHttp < 300;
}

// ============================================================================
// The nho: nhat ky CSV theo ngay
// ============================================================================
static void logToSd(const Sample& s, bool sent) {
  if (!sdReady) return;
  struct tm tm;
  char path[32], stamp[24];
  if (localTime(tm)) {
    strftime(path, sizeof(path), "/pompano/%Y%m%d.csv", &tm);
    strftime(stamp, sizeof(stamp), "%Y-%m-%d %H:%M:%S", &tm);
  } else {
    strlcpy(path, "/pompano/chua_co_gio.csv", sizeof(path));
    snprintf(stamp, sizeof(stamp), "uptime+%lus", (unsigned long)(millis() / 1000));
  }
  bool fresh = !SD.exists(path);
  File f = SD.open(path, FILE_APPEND);
  if (!f) { sdReady = false; Serial.println("[SD] loi ghi, tam ngung ghi the"); return; }
  if (fresh) f.println("thoi_gian,seq,ao,nhiet_do,ph,dien_ap_ph,oxy,nguon_oxy,muc,ly_do,diem_bat_thuong,da_gui,http");
  f.printf("%s,%lu,%s,%.2f,%.2f,%.4f,%.2f,%s,%s,%s,%.2f,%d,%d\n", stamp, (unsigned long)seq, POND_ID,
           s.temp, s.ph, s.phVoltage, s.oxygen, s.doMeasured ? "sensor" : "model",
           LEVEL_NAME[s.level], s.reason, s.anomaly, sent ? 1 : 0, lastHttp);
  f.close();
}

// ============================================================================
// Lenh Serial
// ============================================================================
static void printStatus() {
  Serial.println(F("------ POMPANO NODE ------"));
  Serial.printf("Thiet bi %s / ao %s / fw %s%s\n", DEVICE_ID, POND_ID, FW_VERSION, SIMULATION ? " (mo phong)" : "");
  Serial.printf("WiFi %s RSSI %d | gio %s | ADS %s | SD %s\n", WiFi.status() == WL_CONNECTED ? "OK" : "--",
                WiFi.RSSI(), timeSynced ? "OK" : "--", adsReady ? "OK" : "--", sdReady ? "OK" : "--");
  Serial.printf("Da gui %lu, loi %lu, HTTP cuoi %d\n", (unsigned long)sentOk, (unsigned long)sentFail, lastHttp);
  Serial.printf("Hieu chuan pH: %s (%.3fV@%.2f, %.3fV@%.2f, %.1f C)\n", cal.custom ? "tuy chinh" : "mac dinh", cal.v1, cal.p1, cal.v2, cal.p2, cal.tempC);
  Serial.printf("Da hoc %lu phut, nen T %.2f pH %.2f, doc T %.2f/h pH %.3f/h\n", (unsigned long)learn.minutes, learn.tBase, learn.pBase, slopeT, slopeP);
  Serial.printf("Hien tai: T %.2f pH %.2f (%.4f V) DO %.2f [%s] %s %s\n", current.temp, current.ph, current.phVoltage,
                current.oxygen, current.doMeasured ? "do" : "uoc tinh", LEVEL_NAME[current.level], current.reason);
#if SIMULATION
  Serial.printf("Che do Wokwi: %s (chinh bang Dashboard hoac 'sim safe', 'sim hot', 'sim set 7.8 28 6.2')\n", manualSim.name);
#endif
}

static void handleSerial() {
  static char line[48]; static uint8_t len = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') { if (len < sizeof(line) - 1) line[len++] = c; continue; }
    if (!len) continue;
    line[len] = 0; len = 0;

    if (!strcmp(line, "status")) printStatus();
#if SIMULATION
    else if (!strncmp(line, "sim ", 4)) {
      float p, t, o; char extra;
      if (sscanf(line + 4, "%f %f %f %c", &p, &t, &o, &extra) == 3) {
        if (!setManualScenario("custom", p, t, o)) Serial.println("[SIM] Sai gia tri sim <ph> <temp> <do>");
      }
      else if (!strncmp(line + 4, "set ", 4)) {
        float p, t, o; char extra;
        if (sscanf(line + 8, "%f %f %f %c", &p, &t, &o, &extra) != 3 || !setManualScenario("custom", p, t, o))
          Serial.println("[SIM] Gia tri sai. Mau: sim set 7.8 28 6.2");
      } else if (!setManualScenario(line + 4)) {
        Serial.println("[SIM] Khong co tinh huong nay. Mau: sim safe | hot | cold | ph-low | ph-high | oxygen | combined | offline | invalid | recovery");
      }
    }
    else if (!strcmp(line, "simoff")) setManualScenario("safe");
    else if (!strcmp(line, "simdown")) setManualScenario("offline");
#endif
    else if (!strncmp(line, "cal ", 4)) {
      float buf = atof(line + 4);
      float v = readPhVoltage();
      if (buf < 1 || buf > 13 || isnan(v)) { Serial.println("[CAL] gia tri khong hop le"); continue; }
      // Diem moi thay diem cu co pH gan nhat; giu diem con lai.
      if (!cal.custom) { cal.v1 = v; cal.p1 = buf; cal.v2 = v + 3 * PH_DEFAULT_SLOPE * (buf > 7 ? -1 : 1); cal.p2 = buf + (buf > 7 ? -3 : 3); }
      else if (fabsf(cal.p1 - buf) <= fabsf(cal.p2 - buf)) { cal.v1 = v; cal.p1 = buf; }
      else { cal.v2 = v; cal.p2 = buf; }
      cal.tempC = isnan(current.temp) ? 25.0f : current.temp;
      cal.custom = true;
      saveCalibration();
      Serial.printf("[CAL] pH %.2f = %.4f V. Do doc %.4f V/pH (ly thuyet ~-0.059 x he so khuech dai)\n",
                    buf, v, (cal.v2 - cal.v1) / (cal.p2 - cal.p1));
    }
    else if (!strcmp(line, "calreset")) { prefs.begin("pompano", false); prefs.remove("calOk"); prefs.end(); loadCalibration(); Serial.println("[CAL] ve mac dinh"); }
    else if (!strcmp(line, "relearn")) { learn = Learning(); histLen = 0; saveLearning(); Serial.println("[AI] bat dau hoc lai duong nen"); }
    else Serial.println(F("Lenh: status | cal <pH dung dich chuan> | calreset | relearn"));
  }
}

// ============================================================================
// setup / loop
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\nPOMPANO AI node %s - %s\n", FW_VERSION, DEVICE_ID);

  for (int pin : { PIN_LED_GREEN, PIN_LED_YELLOW, PIN_LED_RED, PIN_LED_BOARD }) { pinMode(pin, OUTPUT); digitalWrite(pin, LOW); }
  digitalWrite(PIN_LED_YELLOW, HIGH);

  loadCalibration();

  ds.begin();
  ds.setResolution(12);
  ds.setWaitForConversion(false);
  if (!ds.getDeviceCount()) Serial.println("[DS18B20] khong tim thay cam bien");

#if SIMULATION
  analogSetPinAttenuation(PIN_SIM_PH_POT, ADC_11db);
#else
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  adsReady = ads.begin(ADS_ADDR);
  if (adsReady) { ads.setGain(GAIN_ONE); ads.setDataRate(RATE_ADS1115_250SPS); }
  else Serial.println("[ADS1115] khong phan hoi o 0x48 - kiem tra day I2C");
#endif

  sdReady = SD.begin(PIN_SD_CS);
  if (sdReady) SD.mkdir("/pompano");
  else Serial.println("[SD] khong co the nho - van chay, khong ghi nhat ky");

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent(onWifiEvent);
  ensureWifi();

  watchdogInit();
  lastMinute = lastSave = millis();
#if SIMULATION
  Serial.println(F("Wokwi mac dinh binh thuong; chi co su co khi kich hoat tu Dashboard (hoac go 'sim hot')."));
#endif
  Serial.println(F("Go 'status' de xem trang thai."));
}

void loop() {
  esp_task_wdt_reset();
  handleSerial();
  ensureWifi();
  if (!timeSynced && time(nullptr) > 1700000000) { timeSynced = true; Serial.println("[NTP] da dong bo gio"); }

  uint32_t now = millis();
  if (now - lastSend < SEND_INTERVAL_MS) { delay(5); return; }
  lastSend = now;
  seq++;

  Sample s;
#if SIMULATION
  s.temp = manualSim.fault ? NAN : manualSim.temp;
  s.ph = manualSim.fault ? NAN : manualSim.ph;
  s.phVoltage = NAN; // pH comes from a named demo scenario, not the analog knob.
  s.oxygen = manualSim.fault ? NAN : manualSim.oxygen;
  s.doMeasured = false;
#else
  s.temp = readTemperature();
  s.phVoltage = readPhVoltage();
  s.ph = voltageToPh(s.phVoltage, s.temp);
  s.oxygen = (isnan(s.temp) || isnan(s.ph)) ? NAN : readOxygen(s.temp, s.ph, s.doMeasured);
#endif
  s.anomalous = current.anomalous;   // giu trang thai de onMinute biet co nen hoc hay khong
  evaluate(s);
  current = s;

  if (s.level != LV_FAULT) {
    minTempSum += s.temp; minPhSum += s.ph; minCount++;
    if (now - lastMinute >= 60000 && minCount) {
      onMinute(minTempSum / minCount, minPhSum / minCount);
      minTempSum = minPhSum = 0; minCount = 0;
      lastMinute = now;
    }
  }
  if (now - lastSave >= SAVE_LEARNING_MS) { saveLearning(); lastSave = now; }

  // Sensor fault deliberately emits invalid telemetry only in Wokwi; physical mode stops invalid POST.
#if SIMULATION
  if (manualSim.mute) lastHttp = -10;   // manual offline demo, not an HTTP error
  else if (manualSim.fault) lastHttp = -20; // manual sensor-fault demo
#endif
  bool sent = false;
#if SIMULATION
  if (manualSim.fault && !manualSim.mute) {
    // Deliberately violates server schema: /api/telemetry must return 400.
    Serial.printf("TLM {\"deviceId\":\"SIM-%s\",\"pondId\":\"%s\",\"ph\":99,\"temp\":-999,\"oxygen\":\"NaN\",\"simulated\":true}\n", POND_ID, POND_ID);
  }
#endif
  if (s.level != LV_FAULT
#if SIMULATION
      && !manualSim.mute
#endif
  ) {
    digitalWrite(PIN_LED_BOARD, HIGH);
    sent = postSample(s);
    digitalWrite(PIN_LED_BOARD, LOW);
    sent ? sentOk++ : sentFail++;
  }
  logToSd(s, sent);
  setLeds(s.level, SIMULATION ? false : learn.minutes < LEARNING_WARMUP_MIN);

  Serial.printf("#%lu T %.2f pH %.2f DO %.2f%s | %s%s%s | AI %.2f | HTTP %d\n", (unsigned long)seq, s.temp, s.ph, s.oxygen,
                s.doMeasured ? "" : "*", LEVEL_NAME[s.level], s.reason[0] ? ": " : "", s.reason, s.anomaly, lastHttp);
}
