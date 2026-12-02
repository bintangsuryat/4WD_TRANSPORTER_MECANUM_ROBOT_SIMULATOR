# TRANSPORTER - FORKLIFT ROBOT SIMULATOR

Simulator web 3D untuk robot transporter dengan **Mecanum 4WD**, forklift, fisika Rapier3D, telemetri, minimap, dan opsi kendali ESP32 melalui WebSocket.

<img width="1920" height="1080" alt="Screenshot (18)" src="https://github.com/user-attachments/assets/7eff247b-992c-4b1b-b440-98c056496b89" />

## Fitur

- Simulasi arena gudang 3D berukuran 8 m × 8 m.
- Fisika 3D Three.js + Rapier3D.
- Kendali robot Mecanum 4WD dan Omni 3WD (Kiwi).
- Gerak maju, mundur, strafe kiri/kanan, diagonal, dan rotasi.
- Forklift dengan kontrol manual dan preset `GROUND`, `CARRY`, `RACK`.
- Pick & place palet pada area Pick-Up, Drop-Off, dan Rack.
- Telemetri posisi, kecepatan, roda, sensor jarak, baterai, dan status forklift.
- Virtual joystick, keyboard, serta gamepad USB/Bluetooth.
- Front Camera POV, Chase Cam, Orbit Cam, dan Fork View.
- Mode `SIMULATION` dan `ESP32 LIVE`.
- Pengaturan jumlah box Pick-Up dari 1 sampai 9.
- Emergency stop dan watchdog hardware untuk operasi ESP32.

## Persyaratan

- Node.js 18 atau lebih baru.
- npm.
- Browser modern dengan dukungan WebGL.
- Untuk gamepad: browser mendukung Web Gamepad API.
- Untuk ESP32: firmware harus menyediakan endpoint WebSocket sesuai protokol pada bagian [Integrasi ESP32](#integrasi-esp32).

## Instalasi

Buka terminal pada folder project:

```bash
cd Project_Transporter
npm install
```

Jika project berada pada path lengkap Windows:

```powershell
cd "C:\Users\LENOVO\Documents\WORKSPACE_DART_2027\Project_Transporter"
npm install
```

## Menjalankan simulator

Jalankan server development:

```bash
npm run dev
```

Vite menampilkan URL lokal, biasanya:

```text
http://localhost:5173
```

Buka URL tersebut pada browser. Tunggu indikator `INITIALIZING PHYSICS ENGINE` selesai sampai arena 3D tampil.

### Akses dari perangkat lain di jaringan

Jalankan Vite pada semua interface:

```bash
npm run dev -- --host 0.0.0.0
```

Buka alamat IP komputer host dari perangkat lain, misalnya:

```text
http://192.168.1.10:5173
```

Firewall Windows harus mengizinkan koneksi ke port Vite.

## Build production

Periksa TypeScript dan buat bundle production:

```bash
npm run build
```

Output tersimpan pada folder `dist/`.

Preview hasil build:

```bash
npm run preview
```

## Tutorial penggunaan simulator

### 1. Pilih tipe robot

Pada toolbar arena, pilih:

- `Mecanum 4WD`: empat roda mecanum.
- `Omni 3WD (Kiwi)`: tiga roda omni.

Pemilihan tipe robot mengganti konfigurasi kinematika, batas kecepatan, jumlah roda, dan model robot.

### 2. Gerakkan robot dengan keyboard

Klik area aplikasi, lalu gunakan tombol berikut:

| Tombol | Fungsi |
|---|---|
| `W` | Maju |
| `S` | Mundur |
| `A` | Strafe kiri |
| `D` | Strafe kanan |
| `Q` | Rotasi kiri / counter-clockwise |
| `E` | Rotasi kanan / clockwise |
| `R` atau `ArrowUp` | Naikkan garpu |
| `F` atau `ArrowDown` | Turunkan garpu |
| `Space` | Emergency stop |

Lepas tombol setelah selesai bergerak. Saat window browser kehilangan fokus, input keyboard otomatis di-reset.

### 3. Gunakan virtual joystick

- Joystick `TRANSLATION` mengatur maju-mundur dan strafe.
- Joystick `ROTATION` mengatur yaw atau rotasi.
- Tarik joystick, lalu lepaskan untuk kembali ke posisi netral.

Pilih mode kecepatan sesuai kebutuhan:

- `FINE`: kontrol presisi, 35%.
- `NORMAL`: kontrol standar, 65%.
- `TURBO`: kecepatan penuh, 100%.

### 4. Kendalikan forklift

Gunakan tombol:

- `RAISE FORK` atau `R` untuk menaikkan garpu.
- `LOWER FORK` atau `F` untuk menurunkan garpu.

Preset ketinggian:

- `GROUND`: posisi terendah untuk masuk ke bawah palet.
- `CARRY`: posisi angkut.
- `RACK`: posisi untuk rak tinggi.

Tutorial pick & place:

1. Turunkan garpu ke `GROUND`.
2. Gerakkan robot ke area `PICK-UP`.
3. Sejajarkan garpu dengan palet.
4. Masukkan garpu ke bawah palet.
5. Naikkan garpu sampai palet terangkat.
6. Bawa palet ke `DROP-OFF` atau `RACK`.
7. Turunkan garpu secara perlahan.
8. Mundurkan robot sampai palet terlepas.
9. Periksa `MISSION PROGRESS` untuk memastikan pengiriman tercatat.

### 5. Atur jumlah box

1. Buka menu pengaturan dengan tombol ikon gear.
2. Cari bagian `PICK-UP BOXES`.
3. Masukkan jumlah `1` sampai `9`.
4. Klik `Apply` atau tekan `Enter`.
5. Klik tombol reset arena bila ingin memulai ulang posisi semua box.

### 6. Atur kamera dan arena

Pilihan kamera:

- `Chase Cam`: kamera mengikuti robot.
- `Orbit Cam`: kamera bebas mengorbit arena.
- `Fork View`: kamera fokus pada area forklift.

Kontrol tambahan:

- `POV ON/OFF`: tampilkan atau sembunyikan Front Camera POV.
- `NIGHT/DAY`: ubah pencahayaan arena.
- `FULLSCREEN`: tampilkan arena dalam mode layar penuh.
- Tombol reset: kembalikan robot dan palet ke posisi awal.

### 7. Gunakan gamepad

1. Hubungkan controller USB atau Bluetooth sebelum membuka simulator.
2. Buka atau refresh halaman simulator.
3. Pastikan panel `GAMEPAD INPUT` menampilkan `Controller Connected`.
4. Gunakan mapping berikut:

| Input gamepad | Fungsi |
|---|---|
| Left stick | Translasi / gerak robot |
| Right stick horizontal | Rotasi |
| `RT` / `RB` | Naikkan forklift |
| `LT` / `LB` | Turunkan forklift |
| `B` / `Circle` | Emergency stop |

Simulator memakai deadzone 0.08 untuk mengurangi drift analog.

## Integrasi ESP32

> Uji semua command dengan robot terangkat atau roda tidak menyentuh lantai. Pastikan hardware memiliki E-Stop fisik. Jangan menjalankan mode live tanpa watchdog firmware.

### Konfigurasi koneksi

1. Pastikan komputer dan ESP32 berada pada jaringan yang sama, atau komputer terhubung ke access point ESP32.
2. Buka menu gear.
3. Isi URL WebSocket, contoh:

```text
ws://192.168.4.1:81/ws
```

4. Klik `Connect ESP32`.
5. Periksa status berubah menjadi `connected`.
6. Klik `SWITCH TO ESP32 LIVE`.
7. Uji gerakan dengan kecepatan `FINE` terlebih dahulu.

Saat koneksi gagal, periksa IP, port, path `/ws`, firewall, dan log serial ESP32.

### Paket command dari web ke ESP32

Simulator mengirim command maksimal 20 Hz atau setiap 50 ms:

```json
{
  "type": "cmd",
  "seq": 1042,
  "vx": 0.45,
  "vy": -0.2,
  "omega": 0,
  "fork_vel": 0.5,
  "fork_target_m": 0.08,
  "estop": false,
  "robot_type": "mecanum4wd"
}
```

`fork_target_m` bersifat opsional. Nilai kecepatan menggunakan satuan SI:

- `vx`, `vy`: meter per detik.
- `omega`: radian per detik.
- `fork_vel`: rentang -1 sampai +1.
- `estop`: `true` wajib menghentikan seluruh aktuator.

### Paket telemetri dari ESP32 ke web

ESP32 dapat mengirim telemetri sekitar 10 Hz atau setiap 100 ms:

```json
{
  "type": "telemetry",
  "robot_type": "mecanum4wd",
  "wheels_rpm": [64, 24, 24, 64],
  "fork_height_m": 0.14,
  "limit_top": false,
  "limit_bottom": false,
  "battery_v": 11.8,
  "ultrasonic_m": [0.85, 1.42, 0.63]
}
```

Urutan `wheels_rpm` Mecanum:

```text
[FL, FR, RL, RR]
```

Urutan `ultrasonic_m`:

```text
[LEFT, CENTER, RIGHT]
```

### Watchdog wajib

Firmware ESP32 harus menghentikan motor dan forklift jika:

- Tidak menerima packet `cmd` selama lebih dari 500 ms.
- Menerima packet dengan `estop: true`.
- Terjadi error komunikasi atau kondisi sensor keselamatan.

## Struktur folder penting

```text
Project_Transporter/
├── README.md
├── PRD.md
├── package.json
├── index.html
└── src/
    ├── App.tsx                         # UI utama dan input kontrol
    ├── config/robotConfig.ts           # Parameter fisik dan batas robot
    ├── kinematics/mecanum.ts           # Kinematika Mecanum
    ├── kinematics/omni3.ts             # Kinematika Omni 3WD
    ├── adapters/RobotAdapter.ts        # Kontrak adapter robot
    ├── adapters/SimulationAdapter.ts   # Adapter simulator lokal
    ├── adapters/Esp32WebSocketAdapter.ts # Adapter WebSocket ESP32
    ├── input/useGamepad.ts             # Pembacaan gamepad
    ├── sim/SimulationEngine.ts         # Three.js + Rapier3D
    └── components/                     # Komponen UI dan visualisasi
```

## Perintah npm

| Perintah | Fungsi |
|---|---|
| `npm install` | Install dependency |
| `npm run dev` | Jalankan server development |
| `npm run build` | Type-check dan build production |
| `npm run preview` | Preview bundle production |

## Troubleshooting

### Arena kosong atau loading tidak selesai

- Pastikan browser mendukung WebGL.
- Refresh halaman.
- Buka DevTools dan periksa error pada Console.
- Jalankan ulang `npm run dev`.
- Gunakan browser versi terbaru.

### Keyboard tidak menggerakkan robot

- Klik area simulator agar halaman memiliki fokus.
- Pastikan kursor tidak sedang berada pada input atau dropdown.
- Tekan `Space`, lalu klik tombol E-Stop untuk release.
- Refresh halaman jika input tertahan setelah tab berpindah.

### Gamepad tidak terdeteksi

- Hubungkan controller sebelum refresh halaman.
- Tekan tombol controller agar browser mengenalinya.
- Pastikan browser mengizinkan Gamepad API.
- Periksa status pada panel `GAMEPAD INPUT`.

### ESP32 tidak terhubung

- Pastikan URL memakai format `ws://IP:PORT/PATH`.
- Pastikan endpoint firmware benar-benar aktif.
- Pastikan komputer dapat menjangkau IP ESP32.
- Pastikan firewall tidak memblokir port.
- Periksa pesan error pada drawer pengaturan.

### Emergency stop aktif

Tekan atau klik tombol E-Stop untuk menghentikan semua command. Klik kembali tombol tersebut untuk release, lalu gunakan reset arena bila diperlukan.

## Parameter default robot

| Parameter | Mecanum 4WD | Omni 3WD |
|---|---:|---:|
| Kecepatan `vx` maksimum | 1.2 m/s | 1.0 m/s |
| Kecepatan `vy` maksimum | 1.2 m/s | 1.0 m/s |
| Kecepatan rotasi maksimum | 2.6 rad/s | 3.2 rad/s |
| Ketinggian forklift maksimum | 0.38 m | 0.30 m |
| Ukuran arena | 8 m × 8 m | 8 m × 8 m |

Parameter dapat diubah pada `src/config/robotConfig.ts`.

## Lisensi dan status project

Project bersifat private (`package.json` menggunakan `private: true`). Dokumen kebutuhan teknis tersedia pada `PRD.md`.
