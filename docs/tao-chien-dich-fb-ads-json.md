# Hướng dẫn Tạo nhanh Chiến dịch Facebook Ads Bản nháp (1 Lệnh duy nhất)

Bộ công cụ này đóng gói toàn bộ quy trình dựng chiến dịch **Meta Ads Manager (2026)** thông qua profile trình duyệt của **Video Studio**, giúp bạn tạo mới 1 chiến dịch kèm nhiều quảng cáo video + copy + CTA + UTM chỉ trong **~2–3 phút** ở trạng thái **Bản nháp (`Draft`)** (tuyệt đối không tự bấm Đăng).

---

## 1. Các file trong bộ công cụ
- **Script thực thi chính:** `scripts/fb-ads-builder.cjs`
- **File cấu hình JSON mẫu (BMS):** `examples/fb-ads-campaign.bms.example.json`

## 2. Thông số tài khoản BMS đã xác minh (dùng lại cho các chiến dịch sau)

| Tham số | Giá trị thực tế |
|---|---|
| **Browser Profile (Video Studio)** | `giadungeur@gmail.com` (`id: a905e94c-b918-4c6e-9844-14d582e6b938`) |
| **Business Portfolio (`businessId`)** | `886644611198277` (*BMS Hệ thống quản lý kinh doanh*) |
| **Tài khoản quảng cáo (`adAccountId`)** | `307899379327228` (*Lê Hoàng Sơn*) |
| **Tập dữ liệu Pixel + CAPI (`datasetId`)** | `1081355511645539` (*BMS — đã gắn trên `https://bms.im/vi`*) |
| **Fanpage mặc định** | *BMS Hệ thống quản lý kinh doanh* |
| **URL đích chuẩn** | `https://bms.im/vi` (Hiển thị: `bms.im`) |

---

## 3. Cách chạy cho chiến dịch mới (3 bước)

1. **Đóng cửa sổ Chrome thường** của profile `giadungeur@gmail.com` (nếu đang mở thủ công không có cổng debug).
2. **Nhân bản file mẫu** `examples/fb-ads-campaign.bms.example.json` thành file mới (ví dụ `examples/fb-ads-retargeting.json`) rồi sửa:
   - `campaign.name`, `campaign.dailyBudgetVnd`
   - `adSet.name`, `adSet.conversionEvent` (`Hoàn tất đăng ký` / `Bắt đầu dùng thử` / `Khách hàng tiềm năng`), `adSet.interestKeywords`
   - Danh sách `ads[]` (`name`, `videoPath`, `headline`, `description`, `primaryText`, `cta`, `utm`)
3. **Chạy đúng 1 lệnh** tại thư mục gốc `e:\Tools\VideoStudio`:
   ```powershell
   node scripts/fb-ads-builder.cjs --config examples/fb-ads-campaign.bms.example.json
   ```
4. Sau khi chạy xong (~2–3 phút), mở link `editorUrl` in ra ở cuối terminal (và xem ảnh chụp kiểm tra trong `output/fb-ads-draft-previews/`), kiểm tra lại rồi tự bấm **Xem trước để đăng → Đăng**.

---

## 4. Các "bẫy" giao diện Meta Ads Manager 2026 đã xử lý tự động trong script

Ghi chú lại để bạn hoặc trợ lý AI về sau không bao giờ mất thời gian dò lại:

1. **Nút `+ Tạo` chiến dịch:** Phải lọc chính xác `/^Tạo$/` (nếu chỉ lọc chứa chữ `Tạo` sẽ bấm nhầm chuông thông báo hoặc nút tạo chế độ xem).
2. **Ô Tên chiến dịch & Ngân sách:** Luôn định vị bằng `placeholder` (`tên chiến dịch` và `số tiền`), tuyệt đối không dò theo giá trị số vì tên chiến dịch có thể chứa `"200k"`.
3. **Vị trí chuyển đổi thuần `Trang web`:** Meta 2026 mặc định chọn `Trang web và mẫu phản hồi tức thì` và giấu `Trang web` bên trong mục gập **`Một vị trí`**. Phải click mở `Một vị trí` rồi click chuột thật vào radio `Trang web`, sau đó mới chọn lại `Tập dữ liệu (Pixel)` và `Sự kiện chuyển đổi` (vì đổi vị trí sẽ reset Pixel).
4. **Lỗi đỏ Lead Gen ToS (`#1815089`, `#2490538`, `#100`):** Ở cấp Quảng cáo, mục **`Tiện ích bổ sung trên trình duyệt`** tự chọn sẵn `Mẫu phản hồi tức thì (gợi ý)`. Phải chuyển sang **`Không thêm`** (`input[type="radio"][value="none"]`) để xóa sạch lỗi đỏ.
5. **Giới hạn 50 MB của Playwright CDP khi upload video:** Phải gọi `fileChooser.setFiles()` **từng video một** (`1-by-1`), không truyền mảng nhiều video > 50 MB cùng lúc. Script tự kiểm tra thư viện tài khoản để bỏ qua các video đã tải lên trước đó.
6. **Gắn Copy, CTA & UTM:** Sau khi xong Wizard chọn video (`Tiếp ... → Xong`), toàn bộ ô `Văn bản chính`, `Tiêu đề`, `Mô tả`, `Nút kêu gọi hành động` (`Đăng ký ngay`) và `Thông số URL` đều chỉnh trực tiếp trên trang Quảng cáo chính (với UTM cần cuộn xuống cuối `scrollTop = 99999`).
7. **Nhân bản & Đổi video cho Quảng cáo 2..N:** Dùng menu **`...` góc trên bên phải** (`x: 1408, y: 22`) → **`Nhân bản nhanh`**, sau đó cuộn đến đúng dòng `File phương tiện · Bắt buộc` để bấm nút thùng rác xóa video cũ rồi bấm **`Thêm file phương tiện` → `Thêm video`** chọn video mới trong thư viện.
