// POMPANO AI - cau hinh node cam bien. Moi mach ESP32 = 1 ao/long nuoi.
#pragma once

// 1 = chay tren Wokwi (bien tro thay dau do pH, khong co ADS1115); 0 = mach that.
// PlatformIO: env "wokwi" tu dat SIMULATION=1 qua build_flags.
#ifndef SIMULATION
#define SIMULATION 0
#endif

// ---------------- Mang & may chu ----------------
#if SIMULATION
static const char* WIFI_SSID     = "Wokwi-GUEST";
static const char* WIFI_PASSWORD = "";
static const int   WIFI_CHANNEL  = 6;
// Neu Wi-Fi ao khong toi duoc may tinh, du lieu van len dashboard qua scripts/wokwi-bridge.mjs.
static const char* SERVER_URL    = "http://host.wokwi.internal:3001/api/telemetry";
#else
static const char* WIFI_SSID     = "TEN_WIFI";
static const char* WIFI_PASSWORD = "MAT_KHAU_WIFI";
static const int   WIFI_CHANNEL  = 0;
static const char* SERVER_URL    = "http://192.168.0.104:3001/api/telemetry"; // IP LAN may chay `pnpm dev`
#endif
static const char* DEVICE_TOKEN  = "";          // trung DEVICE_TOKEN tren server (neu co)
static const char* DEVICE_ID     = "ESP32-A01";
static const char* POND_ID       = "A01";       // 1 chu + 2 so, trung ma ao tren dashboard
static const char* FW_VERSION    = "1.0.0";
static const char* TZ_INFO       = "ICT-7";     // gio Viet Nam (UTC+7)

// ---------------- Chu ky ----------------
static const uint32_t SEND_INTERVAL_MS   = 2000;   // dashboard coi mat ket noi sau 10 s
static const uint32_t WIFI_RETRY_MS      = 10000;
static const uint32_t HTTP_TIMEOUT_MS    = 2500;
static const uint32_t SAVE_LEARNING_MS   = 30UL * 60 * 1000; // luu duong nen vao flash
static const uint32_t WATCHDOG_S         = 30;
static const uint16_t LEARNING_WARMUP_MIN = 120;   // chua bao bat thuong khi moi hoc

// ---------------- Chan ket noi ----------------
// DS18B20 (chong nuoc): DATA -> GPIO4, dien tro keo len 4.7k len 3V3
static const int PIN_DS18B20 = 4;
// ADS1115 (I2C, dia chi 0x48): SDA -> GPIO21, SCL -> GPIO22, VDD 3V3
// Dau ra module pH -> A0 (dam bao < 3.3 V). A1 danh cho dau do DO neu lap them.
static const int PIN_I2C_SDA = 21;
static const int PIN_I2C_SCL = 22;
static const uint8_t ADS_ADDR = 0x48;
static const uint8_t ADS_CH_PH = 0;
static const uint8_t ADS_CH_DO = 1;
// MicroSD (SPI/VSPI): CS -> GPIO5, SCK -> 18, MISO -> 19, MOSI -> 23
static const int PIN_SD_CS = 5;
// Den trang thai (tuy chon) + LED tren board
static const int PIN_LED_GREEN  = 25;
static const int PIN_LED_YELLOW = 26;
static const int PIN_LED_RED    = 27;
static const int PIN_LED_BOARD  = 2;
// Chi dung khi SIMULATION = 1: bien tro gia lap dien ap dau ra module pH (thay ADS1115)
static const int PIN_SIM_PH_POT = 34;

// ---------------- Cam bien oxy hoa tan ----------------
// Bo thiet bi hien tai khong co dau do DO -> dung mo hinh uoc tinh (model_params.h).
#define HAS_DO_SENSOR 0
static const float DO_SAT_VOLTAGE = 1.60f;   // V khi DO bao hoa 100% luc hieu chuan
static const float SALINITY_PPT   = 25.0f;   // do man nuoc noi nuoi (‰)

// ---------------- Nguong (trung Cai dat mac dinh cua dashboard) ----------------
static const float PH_MIN = 7.5f, PH_MAX = 8.5f, PH_DANGER_MIN = 7.0f, PH_DANGER_MAX = 9.0f;
static const float T_MIN  = 26.0f, T_MAX = 30.0f, T_DANGER_MIN = 24.0f, T_DANGER_MAX = 32.0f;
static const float DO_MIN = 5.0f, DO_DANGER_MIN = 4.0f;

// ---------------- Hieu chuan pH mac dinh (module PH-4502C) ----------------
// Thay bang lenh Serial: "cal 6.86" roi "cal 4.00" khi ngam dau do trong dung dich chuan.
static const float PH_DEFAULT_V7    = 2.50f;   // V tai pH 7.00, 25 °C
static const float PH_DEFAULT_SLOPE = -0.18f;  // V / don vi pH, 25 °C
