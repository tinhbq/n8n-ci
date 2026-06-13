# Credential Placeholder Files

Tài liệu này giải thích vai trò của các file trong thư mục:

```txt
credentials/
```

Hiện tại project có:

```txt
credentials/
|-- smtp.placeholder.json
`-- header-auth.placeholder.json
```

Các file này **không phải credential thật**. Chúng là tài liệu mô tả credential mà workflow hoặc project cần có.

## 1. Placeholder Là Gì?

Placeholder credential file là một file JSON dùng để mô tả:

- credential tên gì
- credential type là gì
- cần những environment variables nào
- ghi chú bảo mật khi deploy

Ví dụ:

```json
{
  "name": "smtp-hr-bot",
  "type": "smtp",
  "required_env": {
    "SMTP_HOST": "${SMTP_HOST}",
    "SMTP_PORT": "${SMTP_PORT}",
    "SMTP_USER": "${SMTP_USER}",
    "SMTP_PASSWORD": "${SMTP_PASSWORD}"
  }
}
```

File này không chứa mật khẩu thật. Nó chỉ nói rằng credential SMTP cần các biến môi trường như `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`.

## 2. Vì Sao Không Import Trực Tiếp File Placeholder?

Không import trực tiếp vì đây không phải n8n credential export thật.

Nó thiếu:

- dữ liệu credential đã được n8n encrypt
- credential ownership trong n8n
- project hoặc user mapping
- secret thật

Nếu import trực tiếp, n8n sẽ không hiểu đây là credential hoàn chỉnh.

File import thật được tạo tạm thời bởi:

```txt
scripts/n8n/import-credentials.sh
```

Script này đọc environment variables, tạo JSON đúng schema n8n, chạy `n8n import:credentials`, rồi xóa file tạm.

## 3. Vai Trò Của `smtp.placeholder.json`

File:

```txt
credentials/smtp.placeholder.json
```

mô tả credential SMTP mà workflow email cần.

Nó nói rằng project cần credential:

```txt
name: smtp-hr-bot
type: smtp
```

Workflow `Daily Email Demo` reference credential này trong node Send Email.

Các biến môi trường cần có:

```txt
SMTP_CREDENTIAL_ID
SMTP_CREDENTIAL_NAME
SMTP_HOST
SMTP_PORT
SMTP_SECURE
SMTP_DISABLE_STARTTLS
SMTP_USER
SMTP_PASSWORD
SMTP_FROM_EMAIL
```

Trong đó `SMTP_PASSWORD` là secret, không được commit vào Git.

## 4. Vai Trò Của `header-auth.placeholder.json`

File:

```txt
credentials/header-auth.placeholder.json
```

mô tả credential Header Auth cho các HTTP Request node sau này.

Nó nói rằng project cần credential:

```txt
name: header-auth-demo
type: httpHeaderAuth
```

n8n Header Auth dùng hai field chính:

```json
{
  "name": "X-Demo-Api-Key",
  "value": "replace-with-header-auth-value"
}
```

Ý nghĩa:

- `name`: tên HTTP header
- `value`: giá trị HTTP header

Ví dụ thực tế:

```txt
HEADER_AUTH_HEADER_NAME=X-API-Key
HEADER_AUTH_HEADER_VALUE=real-api-key
```

hoặc:

```txt
HEADER_AUTH_HEADER_NAME=Authorization
HEADER_AUTH_HEADER_VALUE=Bearer real-token
```

`HEADER_AUTH_HEADER_VALUE` là secret, không được commit vào Git.

## 5. Luồng Tạo Credential Thật

Luồng đúng trong project này:

```txt
credentials/*.placeholder.json
    |
    | mô tả credential cần có
    v
.env hoặc CI/CD variables
    |
    | chứa giá trị thật
    v
scripts/n8n/import-credentials.sh
    |
    | tạo credential JSON tạm trong container
    v
n8n import:credentials
    |
    | lưu credential vào database n8n
    v
n8n workflow sử dụng credential
```

Nói ngắn gọn:

```txt
placeholder file = tài liệu
.env = giá trị local
CI/CD variables = giá trị production
import-credentials.sh = code tạo credential thật
n8n database = nơi credential thật được lưu
```

## 6. Vì Sao Cách Này Phù Hợp CI/CD?

Cách này tốt cho CI/CD vì:

- không commit secret thật
- credential contract vẫn nằm trong Git
- deployment có thể chạy tự động
- môi trường khác nhau có secret khác nhau
- workflow JSON vẫn version control được

Ví dụ:

```txt
Development dùng SMTP dev
Staging dùng SMTP staging
Production dùng SMTP production
```

Workflow JSON vẫn giống nhau. Chỉ environment variables thay đổi.

## 7. Khi Nào Cần Thêm Placeholder Mới?

Bạn thêm placeholder mới khi workflow cần credential mới.

Ví dụ sau này thêm workflow gọi Slack API:

```txt
credentials/slack-api.placeholder.json
```

Hoặc thêm workflow gọi internal API:

```txt
credentials/internal-api.placeholder.json
```

Mỗi placeholder nên trả lời được 4 câu hỏi:

```txt
Credential tên gì?
Credential type là gì?
Cần env vars nào?
Secret nào không được commit?
```

## 8. Cách Thêm Một Credential Mới

Giả sử bạn muốn thêm credential `my-api-header`.

Bước 1: tạo placeholder file:

```txt
credentials/my-api-header.placeholder.json
```

Ví dụ:

```json
{
  "name": "my-api-header",
  "type": "httpHeaderAuth",
  "purpose": "Header Auth credential for My API.",
  "required_env": {
    "MY_API_HEADER_NAME": "${MY_API_HEADER_NAME}",
    "MY_API_HEADER_VALUE": "${MY_API_HEADER_VALUE}"
  },
  "notes": [
    "Do not import this placeholder file into n8n.",
    "Never commit real API keys or bearer tokens to Git."
  ]
}
```

Bước 2: thêm biến vào `.env.example`:

```env
MY_API_HEADER_NAME=X-API-Key
MY_API_HEADER_VALUE=replace-with-my-api-key
```

Bước 3: truyền biến vào container trong `docker-compose.yml`:

```yaml
MY_API_HEADER_NAME: ${MY_API_HEADER_NAME:-X-API-Key}
MY_API_HEADER_VALUE: ${MY_API_HEADER_VALUE:-}
```

Bước 4: cập nhật `scripts/n8n/import-credentials.sh` để tạo credential:

```json
{
  "name": "my-api-header",
  "type": "httpHeaderAuth",
  "data": {
    "name": "${MY_API_HEADER_NAME}",
    "value": "${MY_API_HEADER_VALUE}"
  }
}
```

Bước 5: cập nhật `scripts/n8n/verify.sh` để kiểm tra credential tồn tại:

```txt
name: my-api-header
type: httpHeaderAuth
```

Bước 6: cập nhật docs.

## 9. Checklist Khi Code Mở Rộng

Khi thêm credential mới, kiểm tra:

- Có placeholder trong `credentials/`
- Có env vars trong `.env.example`
- Có env vars trong `docker-compose.yml`
- `import-credentials.sh` tạo được credential thật
- `verify.sh` kiểm tra được credential
- Không có secret thật trong Git
- README hoặc docs có giải thích cách dùng

## 10. Nguyên Tắc Cốt Lõi

Không commit secret thật.

Không import placeholder trực tiếp.

Credential thật phải được tạo từ environment variables hoặc secret store.

Placeholder file phải giúp người đọc repo hiểu project cần credential gì.

Script bootstrap phải giúp deployment reproducible.
