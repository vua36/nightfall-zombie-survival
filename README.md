# NIGHTFALL: Zombie Night Survival (3D WebGL)

Game sinh tồn kinh dị 3D chạy trực tiếp trên trình duyệt cho **PC và Mobile**, xây dựng bằng **Three.js + WebGL + Rapier3D Physics + Web Audio API 3D** kèm **Bảng xếp hạng Trực tuyến (Online Leaderboard)**.

## Tính năng nổi bật

- **Đồ họa 3D PBR chân thực**: Thành phố bỏ hoang trong cơn mưa đêm với mặt đường nhựa ướt phản chiếu ánh đèn, vũng nước, bóng đổ thời gian thực, sương mù động, ánh trăng xanh, thùng lửa cam bập bùng, đèn đường chập chờn và chùm tia đèn pin volumetric.
- **Địa danh 3D có thể khám phá**:
  - **Safehouse (Căn cứ trung tâm)**: Thùng lửa giữ ấm, Bàn chế tạo, Tủ sắt ẩn nấp, Trạm phát sóng Radio cứu hộ và **Sân thượng bắn tỉa** có cầu thang leo lên.
  - **Siêu thị (Supermarket)**: Kho đồ ăn, nước uống và Linh kiện Radio.
  - **Nhà thuốc (Pharmacy)**: Băng gạc, thuốc giải độc và Linh kiện Radio.
  - **Đồn cảnh sát (RPD)**: Đèn chớp cảnh báo, kho đạn và Linh kiện Radio.
  - **Xe hỏng trên đường**: Chướng ngại vật và điểm ẩn nấp khi zombie tràn tới.
- **Nhân vật & 4 chủng loại Zombie 3D có khớp cử động**:
  - Người sống sót với hoạt ảnh thở, đi, chạy, cúi, ngắm bắn (ADS), giật súng, nạp đạn, vung vũ khí cận chiến.
  - **Walker** (đi khập khiễng), **Runner** (chạy tốc độ cao về đêm), **Tank** (to lớn, máu dày), **Spitter** (phun axit tầm xa gây nhiễm độc).
  - Hỗ trợ **Headshot** sát thương chí mạng và **bắn vào chân làm gãy chân** khiến zombie phải bò dưới đất.
- **Chu kỳ Ngày (90s) / Đêm (120s) & Sự kiện ngẫu nhiên**:
  - Ban ngày: Thu thập nhu yếu phẩm (Food, Water, Wood, Metal, Medkit, Ammo, Linh kiện Radio), chế tạo 9 vật phẩm (Rìu chiến, Gậy đinh, Đuốc, Băng gạc, Thuốc giải độc, Rào chắn, Bẫy chông, Bom xăng Molotov, Hộp đạn), đặt rào chắn & bẫy phòng thủ.
  - Ban đêm: Phòng thủ trước các đợt wave zombie ngày càng đông; từ Đêm 2 trở đi có sự kiện **Mưa bão sấm chớp** và **Mất điện toàn thành phố**.
  - Điều kiện chiến thắng: Sống sót qua **3 Đêm** hoặc thu thập đủ **3 Linh kiện Radio** và kích hoạt Trạm Radio Cứu hộ tại Safehouse.
- **6 Chỉ số sinh tồn & 3 Lối chơi**:
  - Chỉ số: **Máu (HP)**, **Đói**, **Khát**, **Thể lực (Stamina)**, **Nhiễm độc (Infection)**, **Tinh thần (Sanity — ở trong bóng tối lâu sẽ bị rung & ảo giác)**.
  - Lối chơi chọn từ Menu: **Ẩn nấp (Stealth)**, **Càn quét (Run & Gun)**, **Bắn tỉa (Sniper)**.
- **Âm thanh 3D Web Audio API**: Âm thanh zombie theo khoảng cách & hướng stereo, tiếng từng loại súng + chế độ giảm thanh `[X]`, bước chân theo bề mặt, nhịp tim khi nguy hiểm, thở gấp khi cạn thể lực, mưa/sấm và nhạc nền căng thẳng chỉ phát vào ban đêm.
- **Bảng xếp hạng Online + Local**: Tích hợp backend Node.js + MySQL (`server/`) và client `leaderboard.js` (`night-survival-v1`), tự động lưu cục bộ nếu ngoại tuyến.

## Điều khiển

### PC (Bàn phím + Chuột)
| Phím | Chức năng |
| --- | --- |
| `W A S D` | Di chuyển |
| `Chuột` / `Chuột phải` | Xoay camera ngắm / Ngắm chính xác (ADS) |
| `Chuột trái` | Bắn súng / Chém cận chiến |
| `1` – `4` | Đổi vũ khí (1: Cận chiến, 2: Súng lục, 3: Shotgun, 4: Súng trường) |
| `R` | Thay đạn |
| `E` | Nhặt đồ / Ẩn nấp trong tủ hoặc xe / Kích hoạt Radio cứu hộ |
| `Shift` / `C` / `Space` | Chạy nước rút / Cúi ẩn nấp / Nhảy |
| `F` / `X` | Bật-tắt đèn pin / Bật-tắt giảm thanh Súng lục |
| `G` / `H` | Ném bom xăng Molotov / Dùng nhanh thuốc hồi máu-giải độc |
| `Tab` hoặc `B` | Mở bảng Túi đồ & Chế tạo |
| `Esc` | Tạm dừng |

### Mobile (Cảm ứng)
- **Nửa trái màn hình**: Joystick ảo di chuyển.
- **Nửa phải màn hình**: Kéo để xoay góc ngắm.
- **Các nút hành động**: `BẮN`, `NHẢY`, `NHẶT`, `NẠP`, `CRAFT`, `ĐÈN`, `BOM`.

## Phát triển & Kiểm thử cục bộ

```bash
pnpm install
pnpm test        # Chạy toàn bộ unit test Vitest
pnpm build       # Phục hồi asset, kiểm tra TypeScript và build Vite production
pnpm smoke       # Kiểm thử trình duyệt thật PC + Mobile bằng Playwright
pnpm dev         # Chạy môi trường dev cục bộ
```

### Backend Bảng xếp hạng (`server/`)

```bash
npm --prefix server install
npm --prefix server run db:migrate:leaderboard
npm --prefix server start
```

## Credits

- Fonts: ManusCC0 (regular, medium, bold) và ManusCC0 Sans CJK SC — CC0 1.0 (xem `public/fonts/ManusCC0-LICENSE.txt`).
- Libraries: Three.js (MIT), Rapier3D (Apache-2.0).
