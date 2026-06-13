# Credential Template Catalog

Thư mục này chứa các công thức mẫu để tạo credential mới. Bootstrap không tự quét thư mục
này; chỉ những file được khai báo trong `config/credential-manifest.json` mới được import.

Các mẫu được đối chiếu với credential definitions trong image `n8nio/n8n:2.25.7`.

## Available Templates

| File | n8n credential type | Dùng khi |
|---|---|---|
| `http-basic-auth.credential.template.json` | `httpBasicAuth` | API dùng username/password. |
| `http-header-auth.credential.template.json` | `httpHeaderAuth` | API key hoặc Bearer token trong một header. |
| `http-query-auth.credential.template.json` | `httpQueryAuth` | API key truyền bằng query parameter. |
| `oauth2-client-credentials.credential.template.json` | `oAuth2Api` | Machine-to-machine OAuth2 Client Credentials. |
| `smtp.credential.template.json` | `smtp` | Gửi email qua SMTP. |
| `postgres.credential.template.json` | `postgres` | Postgres node kết nối database nghiệp vụ. |
| `mysql.credential.template.json` | `mySql` | MySQL node kết nối database nghiệp vụ. |
| `ssh-password.credential.template.json` | `sshPassword` | SSH bằng username/password. |
| `ssh-private-key.credential.template.json` | `sshPrivateKey` | SSH bằng private key, khuyến nghị cho production. |

## Add A Credential

Ví dụ thêm Basic Auth:

```bash
cp n8n-credentials/templates/http-basic-auth.credential.template.json \
  n8n-credentials/partner-basic-auth.credential.json
```

Đổi prefix biến môi trường trong file vừa copy nếu cần, sau đó thêm vào
`config/credential-manifest.json`:

```json
{
  "key": "partner-basic-auth",
  "type": "httpBasicAuth",
  "file": "partner-basic-auth.credential.json",
  "environments": ["dev", "staging", "prod"]
}
```

Thêm các biến của credential vào `docker-compose.yml` và `.env.*.example`:

```env
IMPORT_BASIC_AUTH_CREDENTIAL=true
BASIC_AUTH_CREDENTIAL_ID=private-stable-id
BASIC_AUTH_CREDENTIAL_NAME=Partner Basic Auth
BASIC_AUTH_USER=api-user
BASIC_AUTH_PASSWORD=replace-with-secret
```

Nếu workflow dùng credential này, khai báo binding trong `workflow-manifest.json`:

```json
{
  "key": "partner-basic-auth",
  "type": "httpBasicAuth",
  "id": {
    "placeholder": "__PARTNER_BASIC_AUTH_ID__",
    "env": "BASIC_AUTH_CREDENTIAL_ID"
  },
  "name": {
    "placeholder": "__PARTNER_BASIC_AUTH_NAME__",
    "env": "BASIC_AUTH_CREDENTIAL_NAME"
  }
}
```

Trong workflow JSON:

```json
{
  "credentials": {
    "httpBasicAuth": {
      "id": "__PARTNER_BASIC_AUTH_ID__",
      "name": "__PARTNER_BASIC_AUTH_NAME__"
    }
  }
}
```

Cuối cùng:

```bash
bash scripts/validate-workflows.sh
DEPLOY_ENV=dev bash scripts/bootstrap.sh
```

Không cần sửa `scripts/import-credentials.sh`.

## Template Reference Syntax

Mỗi field có thể lấy giá trị từ environment:

```json
{
  "$env": "VARIABLE_NAME",
  "$type": "string",
  "$required": true,
  "$rejectPlaceholder": true
}
```

Các tùy chọn được hỗ trợ:

| Option | Ý nghĩa |
|---|---|
| `$env` | Tên biến môi trường. |
| `$type` | `string`, `boolean`, `integer`, `number`, hoặc `json`. |
| `$default` | Giá trị mặc định khi biến không được khai báo. |
| `$required` | Báo lỗi nếu biến thiếu hoặc rỗng. |
| `$rejectPlaceholder` | Chặn `replace-with-*`, `change-me` và example values. |
| `$min`, `$max` | Giới hạn giá trị số. |
| `$placeholderValues` | Danh sách placeholder bổ sung cần chặn. |

## Security Notes

- Không ghi secret, credential ID hoặc credential name thật vào template.
- SSH private key nên được nạp từ protected CI variable hoặc secret manager.
- Với Header Auth Bearer token, đặt header name là `Authorization` và value là
  `Bearer <token>`.
- OAuth2 Authorization Code cần thao tác consent trên UI sau khi import. Template ở đây dùng
  Client Credentials để có thể tự động hóa hoàn toàn.
- Credential database trong workflow nên kết nối business database, không dùng database nội
  bộ của n8n.
