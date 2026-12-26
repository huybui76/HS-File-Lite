# HS File 0.3 trên Mac
VJ có thể thêm file, đọc deck từ AVC hoặc Arena, xuất MOV và tự thay từng ô đã dừng nếu kiểm tra được. Giữ bố cục 0.2.
1. Đọc nguồn và REST cục bộ, nhóm theo đường dẫn. Kiểm tra bằng bản AVC lưu trên máy và máy chủ thử cục bộ.
2. Xuất tạm, giải mã, so khung và âm thanh, công bố không ghi đè. Test nguồn thật, alpha, huỷ và xung đột.
3. Lưu hàng đợi, kiểm tra lại clip theo ID trước khi thay, chờ nếu chưa chắc. Test giao diện, mất kết nối và chuyển trạng thái.
4. Build, ký, sao lưu bản cũ và mở app mới. Không thử ghi vào show của người dùng. Không đổi deck tự động.
Giới hạn cần xác minh riêng gồm hiệu năng khi diễn và khả năng giữ thiết lập của Arena.

## HS File Studio 0.5
Operator workload: keep the existing non-destructive DXV library; bring HS Control batch audio and documents over, add independent Preview and Program for video and slides. Follow the four approved HS images. Ink #101e30, cyan #68caff, mint meters, red Program, SF Pro, 8px spacing, 22/56/22 split. 
1. Port HS Control (cargo test). 2. Native Mac output (media fixtures and Syphon/NDI receiver). 3. Bind workspace, queue, transport, documents and remote controls (interaction and viewport checks). 4. Integration on a duplicate of RAPPER only, verify original hash, signed install and launch.
Preserve user media and show. Avoid auto-triggering at launch. Verify embedded media separately from native PowerPoint. Record unsupported hardware scenarios separately.
