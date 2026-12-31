# GenHub POS

Phần mềm quản lý bán hàng/POS cho SME Việt Nam.

## Tech Stack

- Frontend: Next.js 16, React 19, Tailwind CSS 4, Zustand, Sonner
- Backend: NestJS 11, Prisma 7, PostgreSQL 16, Redis 7
- Auth: JWT, refresh token cookie, bcrypt, RBAC
- Deploy: Docker Compose, Prisma Migrate

## Chạy thử trên máy cá nhân

```bash
cp .env.example .env
# Điền JWT_SECRET và POSTGRES_PASSWORD, mỗi cái một chuỗi: openssl rand -hex 32
# Đặt FRONTEND_URL=http://localhost:3000, ALLOW_REGISTRATION=true,
#     SMTP_HOST=mailpit, SMTP_PORT=1025, SMTP_FROM=test@example.com
docker compose --profile mail-test up -d --build
```

Mở `http://localhost:3000`. Mã xác nhận nằm trong hộp thư giả `http://localhost:8025`.
Muốn có dữ liệu mẫu thì thêm `ENABLE_DEMO_SEED=true` (không bật trên dữ liệu thật).

## Triển khai trên máy chủ Ubuntu 24.04 (amd64)

Cần khoảng 4 GB RAM và 40 GB ổ đĩa. Các container bị giới hạn tổng cộng khoảng 2,4 GB RAM.
Build ngay trên máy chủ, đừng chép image từ máy Mac dùng chip Apple (arm64) sang.

Dòng có `sudo` cần quyền quản trị, các dòng khác chạy bằng tài khoản thường.

### 1. Cài Docker

```bash
sudo timedatectl set-timezone Asia/Ho_Chi_Minh
sudo apt update && sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable docker
sudo usermod -aG docker "$USER"
```

Đăng xuất rồi đăng nhập lại để nhóm `docker` có hiệu lực. Nhóm này có quyền ngang root.

### 2. Tải mã nguồn và tạo `.env`

```bash
sudo install -d -o "$USER" /opt/pos
git clone <địa-chỉ-repo> /opt/pos
cd /opt/pos/genhub
cp .env.example .env && chmod 600 .env
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|; s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 32)|" .env
nano .env    # điền các dòng SMTP_...; FRONTEND_URL điền ở bước 3
```

- Phải có SMTP thật trước khi tạo tài khoản: mã xác nhận đăng ký và mã quên mật khẩu đều gửi qua email.
- Cất một bản `.env` vào trình quản lý mật khẩu. Script sao lưu không chép file này.
- `POSTGRES_PASSWORD` chỉ có tác dụng lần chạy đầu tiên. Sửa nó trong `.env` về sau sẽ làm backend không vào được database.

### 3. HTTPS bằng Tailscale Serve

App chỉ nghe trên `127.0.0.1:3000`. Tailscale Serve cấp chứng chỉ HTTPS và chỉ cho thiết bị trong tailnet truy cập; không cần mở cổng router hay mua tên miền. Dùng cổng 8443 để không đụng dịch vụ đang giữ cổng 443.

Trong trang quản trị Tailscale, mục DNS: bật **MagicDNS** và **HTTPS Certificates**. Sau đó trên máy chủ:

```bash
curl -fsSL https://tailscale.com/install.sh | sudo sh    # bỏ qua nếu đã cài
sudo tailscale up                                        # bỏ qua nếu đã đăng nhập
sudo tailscale serve --bg --https=8443 http://127.0.0.1:3000
tailscale serve status                                   # hiện địa chỉ https://...ts.net:8443
```

- Ghi địa chỉ HTTPS vừa hiện vào `FRONTEND_URL` trong `.env`. Backend từ chối khởi động nếu đặt URL HTTP ngoài địa chỉ loopback, vì trình duyệt chỉ lưu cookie phiên `Secure` qua HTTPS khi truy cập từ máy khác.
- Cài Tailscale trên từng điện thoại, máy tính bảng, PC của cửa hàng.
- Trang quản trị, mục Machines: chọn **Disable key expiry** cho máy chủ và các máy bán hàng, nếu không máy sẽ mất kết nối khi khóa hết hạn.
- Giữ `FRONTEND_BIND_ADDR=127.0.0.1`. Giới hạn số lần đăng nhập sai dựa vào IP mà Tailscale Serve ghi vào `X-Forwarded-For`; ai vào thẳng cổng 3000 có thể giả IP này.
- Đừng dùng `tailscale funnel`: lệnh đó mở app ra Internet.
- Gói Personal miễn phí của Tailscale chỉ cho mục đích phi thương mại; cửa hàng cần gói trả phí.

Nếu sau này thay bằng Nginx, proxy phải **ghi đè** IP khách: `proxy_set_header X-Forwarded-For $remote_addr;` (không dùng `$proxy_add_x_forwarded_for`, vì giới hạn số lần đăng nhập dựa vào IP này) và đặt `client_max_body_size 12m;` để tải được ảnh.

### 4. Khởi động

```bash
docker compose up -d --build
docker compose ps                  # postgres, redis, backend phải là healthy
docker compose logs backend        # không được có dòng ERROR hay WARNING ở đầu
```

Để trống `TRUSTED_PROXY_IP` khi Tailscale Serve hoặc Nginx chạy trên cùng máy: với `FRONTEND_BIND_ADDR=127.0.0.1`, frontend tự nhận ra proxy và tính hạn mức đăng nhập riêng cho từng thiết bị. Chỉ điền IP khi proxy nằm ở máy khác. Điền sai thì mọi máy của tất cả cửa hàng dùng chung một hạn mức: một nơi gõ sai mật khẩu 10 lần thì các nơi khác không đăng nhập được trong một phút.

### 5. Tạo tài khoản chủ cửa hàng, rồi khóa đăng ký

```bash
sed -i 's/^ALLOW_REGISTRATION=.*/ALLOW_REGISTRATION=true/' .env && docker compose up -d
```

Mở `https://...ts.net:8443/register`, nhập mã nhận qua email và tạo tài khoản chủ. Xong khóa lại ngay:

```bash
sed -i 's/^ALLOW_REGISTRATION=.*/ALLOW_REGISTRATION=false/' .env && docker compose up -d
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3000/api/v1/auth/register    # phải ra 403
```

Tài khoản nhân viên do chủ tạo trong Cài đặt.

### 6. Sao lưu hằng ngày

```bash
sudo ./deploy/backup.sh            # chạy thử, in ra thư mục bản sao lưu
echo '30 2 * * * root /opt/pos/genhub/deploy/backup.sh >> /var/log/genhub-backup.log 2>&1' | sudo tee /etc/cron.d/genhub-backup
```

Mỗi bản gồm database và ảnh sản phẩm, nằm trong `/var/backups/genhub`, giữ 14 ngày.

**Việc còn thiếu:** bản sao lưu vẫn nằm cùng ổ đĩa với dữ liệu. Hãy thêm lệnh chép ra ngoài (đã mã hóa) vào chỗ đánh dấu `OFF-SITE COPY` trong `deploy/backup.sh` trước khi bán hàng thật.

### 7. Thử khởi động lại máy

```bash
sudo reboot
# đăng nhập lại, đợi khoảng một phút
cd /opt/pos/genhub && docker compose ps && tailscale serve status
```

## Tự động cập nhật

Push lên `main` thì GitHub Actions dựng app và chạy test. Đạt thì nó đẩy commit đó sang nhánh `production`. Máy chủ xem nhánh này mỗi 2 phút, có bản mới thì dựng, sao lưu, thử thay đổi database trên một bản sao rồi mới chuyển sang; bước nào hỏng thì giữ hoặc quay lại bản cũ. Máy chủ chủ động kéo về nên không cần mở cổng hay đưa mật khẩu máy chủ cho GitHub.

Bật một lần trên máy chủ (thư mục app và tên project xem bằng `docker compose ls`):

```bash
sudo bash deploy/auto-update.sh install /opt/pos/genhub genhub
journalctl -u genhub-update -n 50                # xem lần cập nhật gần nhất
sudo systemctl disable --now genhub-update.timer # tắt
```

- App ngừng vài giây khi chuyển bản, nên push ngoài giờ bán.
- Muốn quay lại bản cũ: `git revert` rồi push. Không sửa code trực tiếp trên máy chủ.
- Bản bị lỗi không được thử lại; push bản sửa thì máy chủ mới cập nhật tiếp.
- Script này chạy bằng quyền root và lấy code từ repo, nên ai push được lên `main` là điều khiển được cả máy chủ. Bật xác thực hai bước cho tài khoản GitHub.

## Cập nhật và quay lui bằng tay

```bash
cd /opt/pos/genhub
sudo ./deploy/backup.sh                          # ghi lại thư mục nó in ra
git rev-parse HEAD                               # ghi lại phiên bản đang chạy
git pull
docker compose pull postgres redis && docker compose build --pull
docker compose up -d
```

Backend tự chạy migration khi khởi động. Nên cập nhật ngoài giờ bán.

Quay lui khi bản mới **không** thêm thư mục nào trong `backend/prisma/migrations`:

```bash
git checkout <phiên-bản-cũ> && docker compose up -d --build
```

Nếu bản mới có thêm migration thì phải khôi phục cả bản sao lưu trước khi cập nhật (mất các đơn bán sau lúc sao lưu): chạy `git checkout <phiên-bản-cũ>`, rồi làm phần Khôi phục.

### Nâng cấp database đã có dữ liệu từ bản trước tháng 12/2026

Chỉ cần làm một lần. Database mới tạo thì bỏ qua phần này.

1. Sao lưu và tải bản mới, **chưa** chạy `docker compose up`:

```bash
sudo ./deploy/backup.sh
git pull && docker compose build --pull
```

Nếu bản đang chạy chưa có thư mục `deploy/` thì chạy `git pull` trước rồi mới sao lưu.

2. Tìm dữ liệu sai làm migration dừng lại (chỉ đọc, phải ra `(0 rows)`):

```bash
docker compose exec -T postgres psql -U genhub -d genhub < deploy/check-before-upgrade.sql
```

Có dòng nào thì sửa trước: giá và tồn kho âm sửa trong app, còn dòng tồn kho trùng hoặc vai trò trùng phải sửa trong database, và cần người quyết định giữ số nào.

3. Bản cũ cho phép nhân viên tạo thêm tài khoản chủ mà danh sách nhân viên không hiện. Xem lại danh sách này (chỉ đọc) và phải nhận ra **mọi** địa chỉ trong đó:

```bash
docker compose exec postgres psql -U genhub -d genhub -c "SELECT u.email FROM users u JOIN roles r ON r.id = u.\"roleId\" WHERE r.slug = 'owner' OR u.\"isOwner\";"
```

4. Backend không còn chạy bằng root, nên đổi chủ thư mục ảnh rồi khởi động:

```bash
docker compose run --rm --no-deps --user root --entrypoint chown backend -R node:node /app/uploads
docker compose up -d
```

**Nếu migration vẫn dừng:** dữ liệu chưa bị thay đổi, nhưng backend khởi động lại liên tục. Lần đầu log ghi rõ ràng buộc nào sai, các lần sau chỉ còn `P3009`. Dừng backend, sửa dữ liệu, rồi đánh dấu để chạy lại:

```bash
docker compose logs backend | grep -m1 -A10 P3018    # nguyên nhân thật
docker compose stop backend
# sửa dữ liệu, chạy lại bước 2 đến khi ra (0 rows)
docker compose run --rm --no-deps --entrypoint npx backend prisma migrate resolve --rolled-back 20261228000000_order_request_id_and_checks
docker compose up -d
```

**Bản demo rất cũ tạo database bằng `prisma db push`:** migration báo lỗi vì bảng đã có sẵn. Sao lưu trước, rồi hoặc dùng volume database mới, hoặc đánh dấu migration đầu tiên là đã áp dụng (`prisma migrate resolve --applied`) sau khi xác nhận schema khớp.

## Khôi phục

Trên máy mới: làm bước 1 đến 3, chưa chạy bước 4. Trên máy đang chạy thì phải xóa dữ liệu hiện tại trước:

```bash
sudo ./deploy/backup.sh                          # giữ lại hiện trạng
docker compose down
docker volume rm genhub_postgres_data genhub_backend_uploads    # XÓA HẲN dữ liệu hiện tại
```

Sau đó:

```bash
docker compose build
docker compose up -d --wait postgres
sudo ./deploy/restore.sh /var/backups/genhub/<thư-mục>
docker compose up -d
```

Script từ chối chạy nếu database không trống. Nên thử khôi phục trên một máy khác ít nhất một lần trước khi mở bán.

## Cấu trúc dự án

```text
genhub/
├── backend/          # NestJS API
│   ├── prisma/       # Schema + migrations + optional demo seed
│   ├── src/          # Modules auth, products, orders, inventory, ...
│   └── Dockerfile
├── frontend/         # Next.js app
│   ├── src/app/      # Login, dashboard, POS, products, ...
│   ├── src/components/
│   └── Dockerfile
├── deploy/           # Script sao lưu và khôi phục
└── docker-compose.yml
```
