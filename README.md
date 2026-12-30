# HS File Lite

| Hệ điều hành | Bộ cài |
| --- | --- |
| Windows x64 | [0.6.10 · Rust](https://github.com/huybui76/HS-File-Lite/releases/download/v0.6.10/HS-File-Lite-0.6.10-Windows-x64-Rust-Setup.exe) |
| macOS Apple Silicon | [0.6.2 · DMG](https://github.com/huybui76/HS-File-Lite/releases/tag/v0.6.2) |

## Windows

Đóng HS File Lite nếu đang chạy, rồi mở bộ cài EXE trên Windows 10 hoặc Windows 11 x64. Bộ cài kèm FFmpeg, FFprobe và Microsoft Edge WebView2 Runtime x64. WebView2 được cài ngoại tuyến khi máy chưa có. Trên Windows N, Media Feature Pack được cài qua Windows Update khi cần. Windows có thể yêu cầu quyền quản trị và khởi động lại, sau đó chạy lại bộ cài. Bộ cài thử khởi tạo Direct3D 11 và giải mã H.264 trước khi thay ứng dụng. Nếu bước này báo lỗi thiết bị, kiểm tra Windows Update và trình điều khiển GPU của máy.

Trong **Quảng cáo 24/7**, các tùy chọn tự mở khi đăng nhập Windows, tự phát và tự chọn màn hình ngoài có thể bật riêng. **Mẫu hai ca** chạy thư mục thứ nhất từ 06:00 đến 12:00, thư mục thứ hai từ 13:00 đến 18:00 và xuất màn đen ngoài hai khung giờ. Tạo hai thư mục trong danh sách phát, thêm nội dung, chọn mẫu rồi bấm **Áp dụng**. Các khung giờ và thư mục có thể chỉnh trước khi áp dụng.

### Đóng gói Windows

Mã nguồn Windows nằm trong `src-tauri`, `ui` và `windows`. Build bản release x64 với tính năng `tauri/custom-protocol`. Dùng `windows/package-rust.py` với tệp `hs-file.exe`, thư mục công cụ NSIS và bộ cài WebView2 Evergreen Standalone x64. Chạy `python windows/package-rust.py --help` để xem tham số. Có thể dùng `--media` để chỉ định thư mục chứa `ffmpeg.exe`, `ffprobe.exe`, `LICENSE` và `README.txt` của bản phân phối FFmpeg, cùng `--makensis` để chọn trình biên dịch NSIS. Bộ cài giữ kèm thông tin nguồn, cấu hình build và giấy phép của FFmpeg.

## Dùng trên Mac

- Mở HS File. Bật Webserver và REST API trong Preferences của Arena. Cài đặt cho phép chọn cổng. Ứng dụng thử localhost và các địa chỉ LAN riêng của chính máy. Khi mất kết nối, ứng dụng thử lại sau 8 giây. Theo dõi tự động chỉ đọc deck hiện tại. Khi không phát hoặc xem trước, chọn mũi tên cạnh Quét lại để quét tất cả deck. Arena lần lượt chuyển deck, xác nhận lưới clip ổn định và trở về deck ban đầu. Nếu xảy ra lỗi hãy xem nhật ký và kiểm tra lại deck.
- Nút **Mở .avc** đọc các deck đã lưu. **Thêm file** nhận nhiều nguồn từ Finder. Các nguồn này chỉ xuất file. Khi một đường dẫn cũng có trong deck đang kết nối, kiểm tra số ô liên kết trong hộp thoại trước khi bắt đầu.
- Bấm một dòng để mở bảng bên phải, phát, tua, chỉnh âm lượng và cuộn xem thông số cùng các ô dùng chung file. Nguồn DXV hoặc âm thanh riêng có thể cần thời gian tạo bản xem trước. Mặc định giữ kích thước gốc. Các mức −15%, −25%, −35% và thanh kéo 0–99% giảm theo từng chiều. Full HD giữ tỉ lệ trong khung 1920 × 1080 và không phóng lớn. Đánh dấu từng dòng hoặc nhiều dòng để giữ kích thước, giảm theo phần trăm hoặc giới hạn Full HD. Đo file thật chạy mẫu tối đa 4 giây. Ước tính hàng đợi dựa trên kích thước và tốc độ các lần đổi gần đây, chưa tính thời gian chờ Arena.
- Xuất MOV DXV3 trong DXV3 cạnh nguồn hoặc thư mục riêng. DXT1 qua FFmpeg, alpha dùng BC3 premultiplied với khối DXV3 dạng raw, dung lượng có thể lớn. Khử xen kẽ theo field order, để FFmpeg xử lý metadata màu SDR. Chặn PQ và HLG có cờ. Âm thanh dùng track đầu tiên PCM 16-bit. Chế độ diễn dùng một file và ưu tiên thấp. Chế độ khác cho phép tối đa 4 file.
- Trước khi công bố file, giải mã toàn bộ, so khung, mốc thời gian, kích thước và số mẫu PCM. Tên trùng sẽ thêm số. Huỷ trong ứng dụng để dọn file tạm. Thoát cưỡng bức có thể để lại thư mục .hs-file-*.
- Thay qua REST theo ID sau khi đối chiếu deck, ô và đường dẫn, chỉ khi nhận được trạng thái dừng đã biết. Khi Arena vẫn chọn nhiều clip sau khi kéo cả nhóm, hãy chọn một ô duy nhất để ứng dụng có thể lưu và khôi phục lựa chọn an toàn. Chờ khi mất kết nối, ngừng tự thử nếu đã gửi lệnh nhưng phản hồi không chắc chắn. Chọn Chờ thay để dùng lại bản đã xuất, bấm Thay để tiếp tục. Ô có audio riêng chỉ cho phép xuất video. Có thể chọn thêm thư mục dự phòng nếu đích chính thiếu chỗ hoặc không ghi được. Khi mở lại HS File, chế độ tự động tắt và hàng đợi trước đó cần khởi động lại. Danh sách và nhật ký lưu cục bộ.
- API không khoá thao tác trigger giữa lúc kiểm tra và thay. Tránh bấm clip đang được thay. Cần thử trên bản sao show trước buổi diễn, đặc biệt alpha, GIF, màu, hiệu ứng, điểm cue, tốc độ, lựa chọn clip và audio. Không có bảo đảm Arena giữ mọi thông số.

## Build và test

Cần Xcode Command Line Tools, Rust, Node với jsdom 31, Homebrew FFmpeg 8.1 và thư viện libavformat, libavcodec, libavutil tại /opt/homebrew. Chạy bash tests/check.sh. Đặt HS_SHOW thành đường dẫn bản .avc để thử thêm. Dùng bash tests/package.sh với đường dẫn tuyệt đối đến thư mục staging mới để build và ký ad hoc. Tệp src-tauri/src/stb_dxt.h giữ nguyên thông tin giấy phép của tác giả. Bản mở bằng trình duyệt là mô phỏng 0.2.

## Tài liệu

- https://v2.tauri.app/concept/architecture/
- https://resolume.com/support/restapi
- https://resolume.com/support/en/websocket-api
- https://resolume.com/docs/restapi/
- https://resolume.com/support/en/conversion-with-alley
- https://ffmpeg.org/doxygen/trunk/dxvenc_8c.html

## Kiểm tra khi thay media trong Arena 7.28.1

Chỉ thay khi thông tin deck và lần đọc lại theo ID đều báo Disconnected (index 1). HS File đọc ô được chọn ngay trước khi thay. Nếu Arena tự chọn ô vừa nạp thì ứng dụng trả lại lựa chọn cũ, trừ khi người dùng đã chuyển sang ô khác. Khi Arena lấy tên file đích làm tên clip, ứng dụng trả lại tên cũ nếu clip vẫn dừng. Sau đó đối chiếu thông số lồng trong transport, video, audio, hiệu ứng và các nhóm khác. Nhật ký nêu đường dẫn trường bị lệch. Không tự gửi lại lệnh mở nếu chưa chắc kết quả. Mô tả file, định dạng, đường dẫn và vị trí phát tức thời không dùng làm thông số tĩnh.
