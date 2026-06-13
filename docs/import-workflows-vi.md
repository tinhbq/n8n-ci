# Import Workflows Script

Tài liệu này giải thích file:

```txt
scripts/n8n/import-workflows.sh
```

Mục tiêu của script này là import tất cả workflow được khai báo trong:

```txt
workflows/workflows.manifest.json
```

vào n8n container.

## 1. Vai Trò Của `import-workflows.sh`

Script này là cầu nối giữa:

```txt
workflow JSON trong Git
    |
Docker bind mount
    |
n8n CLI
    |
n8n database
```

Nó không tạo workflow bằng tay trong UI. Nó lấy workflow JSON đã version control trong Git và import vào n8n bằng CLI.

## 2. Luồng Tổng Quát

Flow hiện tại:

```txt
Đọc manifest trên host
    |
Validate manifest entries
    |
In danh sách workflow sẽ import
    |
Kiểm tra file workflow tồn tại trên host
    |
Kiểm tra container nhìn thấy file workflow
    |
Chạy n8n import:workflow
    |
Apply active state
    |
Restart n8n
```

## 3. Vì Sao Cần Manifest?

Trước đây script chỉ import một file:

```txt
workflows/daily-email.workflow.json
```

Cách đó không linh hoạt. Khi thêm workflow mới, script phải sửa hardcode.

Bây giờ project dùng manifest:

```txt
workflows/workflows.manifest.json
```

Ví dụ:

```json
{
  "workflows": [
    {
      "id": "daily-email-demo",
      "name": "Daily Email Demo",
      "file": "daily-email.workflow.json",
      "active": true
    },
    {
      "id": "api-health-check-demo",
      "name": "API Health Check Demo",
      "file": "api-health-check.workflow.json",
      "active": true
    }
  ]
}
```

Manifest trả lời 4 câu hỏi:

```txt
Workflow ID là gì?
Workflow name là gì?
File JSON nằm ở đâu?
Workflow có cần active không?
```

Sau này thêm workflow mới, bạn chỉ cần thêm file JSON và thêm entry vào manifest.

## 4. Các Biến Cấu Hình Chính

Script có các biến:

```bash
N8N_SERVICE="${N8N_SERVICE:-n8n}"
RESTART_N8N_AFTER_IMPORT="${RESTART_N8N_AFTER_IMPORT:-true}"
WORKFLOW_MANIFEST="${WORKFLOW_MANIFEST:-workflows/workflows.manifest.json}"
CONTAINER_WORKFLOW_DIR="${CONTAINER_WORKFLOW_DIR:-/files/workflows}"
```

Ý nghĩa:

- `N8N_SERVICE`: tên service n8n trong Docker Compose.
- `RESTART_N8N_AFTER_IMPORT`: có restart n8n sau import không.
- `WORKFLOW_MANIFEST`: manifest trên host.
- `CONTAINER_WORKFLOW_DIR`: thư mục workflow bên trong container.

Docker Compose mount:

```yaml
./workflows:/files/workflows
```

Vì vậy:

```txt
Host:      workflows/api-health-check.workflow.json
Container: /files/workflows/api-health-check.workflow.json
```

## 5. Vì Sao Có Git Bash Path Guard?

Đầu script có:

```bash
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"
```

Trên Windows Git Bash, path Linux như:

```txt
/files/workflows/api-health-check.workflow.json
```

có thể bị tự đổi thành path Windows sai:

```txt
C:/Program Files/Git/files/workflows/api-health-check.workflow.json
```

Hai biến trên chặn việc rewrite path này.

## 6. Hàm `docker_compose`

Script dùng wrapper:

```bash
docker_compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    echo "Docker Compose is required." >&2
    return 127
  fi
}
```

Mục tiêu là hỗ trợ cả:

```bash
docker compose
```

và:

```bash
docker-compose
```

## 7. Hàm `read_manifest`

`read_manifest` đọc manifest từ host, encode base64, rồi truyền vào container:

```bash
manifest_b64="$(base64 < "${WORKFLOW_MANIFEST}" | tr -d '\r\n')"
docker_compose exec -T \
  -e MANIFEST_B64="${manifest_b64}" \
  "${N8N_SERVICE}" node - <<'NODE'
```

Lý do làm như vậy:

- tránh đọc manifest cũ trong container nếu bind mount chưa sync
- tránh lỗi quote khi chạy `node -e` qua Git Bash/Docker trên Windows
- vẫn dùng Node trong container để parse JSON chuẩn

Node sẽ decode:

```js
const manifest = JSON.parse(
  Buffer.from(process.env.MANIFEST_B64, 'base64').toString('utf8')
);
```

Sau đó in ra từng workflow theo format tab-separated:

```txt
workflow_id<TAB>workflow_name<TAB>workflow_file<TAB>active
```

Ví dụ:

```txt
daily-email-demo    Daily Email Demo    daily-email.workflow.json    true
api-health-check-demo    API Health Check Demo    api-health-check.workflow.json    true
```

## 8. Vì Sao Dùng `mapfile`?

Script từng dùng dạng:

```bash
while read ...; do
  docker compose exec ...
done <<< "${manifest_rows}"
```

Cách này có lỗi thực tế: `docker compose exec` có thể đọc stdin của vòng lặp và làm mất các dòng tiếp theo. Kết quả là manifest có 2 workflow nhưng chỉ import workflow đầu tiên.

Hiện tại script dùng:

```bash
mapfile -t manifest_lines <<< "${manifest_rows}"

for manifest_line in "${manifest_lines[@]}"; do
  IFS=$'\t' read -r workflow_id workflow_name workflow_file workflow_active <<< "${manifest_line}"
  ...
done
```

Cách này đưa manifest vào array trước. Sau đó `docker compose exec` không thể tiêu thụ stdin của loop nữa.

Đây là bài học quan trọng khi viết Bash script có gọi Docker command trong vòng lặp.

## 9. Kiểm Tra File Trước Khi Import

Script kiểm tra file workflow tồn tại trên host:

```bash
[[ -f "workflows/${workflow_file}" ]] || fail "Missing workflows/${workflow_file}"
```

Sau đó kiểm tra container cũng nhìn thấy file:

```bash
docker_compose exec -T "${N8N_SERVICE}" test -f "${CONTAINER_WORKFLOW_DIR}/${workflow_file}" ||
  fail "Container ${N8N_SERVICE} cannot see ${CONTAINER_WORKFLOW_DIR}/${workflow_file}..."
```

Điều này giúp phát hiện lỗi bind mount sớm.

Nếu host có file nhưng container không thấy file, vấn đề thường nằm ở:

- container chưa recreate
- Docker Compose mount sai thư mục
- bạn đang chạy script ở project khác
- file chưa được lưu vào đúng workspace

## 10. Import Workflow

Command import chính:

```bash
docker_compose exec -T "${N8N_SERVICE}" n8n import:workflow \
  --input="${CONTAINER_WORKFLOW_DIR}/${workflow_file}"
```

Ví dụ với API workflow:

```bash
n8n import:workflow --input=/files/workflows/api-health-check.workflow.json
```

n8n CLI sẽ đọc file JSON và lưu workflow vào database.

## 11. Apply Active State

Sau import, script apply trạng thái publish từ manifest:

```bash
if [[ "${workflow_active}" == "true" ]]; then
  docker_compose exec -T "${N8N_SERVICE}" n8n publish:workflow \
    --id="${workflow_id}"
else
  docker_compose exec -T "${N8N_SERVICE}" n8n unpublish:workflow \
    --id="${workflow_id}"
fi
```

Nếu manifest ghi:

```json
"active": true
```

script sẽ publish/activate workflow.

Nếu manifest ghi:

```json
"active": false
```

script sẽ để workflow inactive.

Project dùng `publish:workflow` và `unpublish:workflow`, phù hợp với n8n 2.x và đảm bảo webhook/schedule được đăng ký vào runtime sau khi restart.

## 12. Restart n8n

Cuối script:

```bash
if [[ "${RESTART_N8N_AFTER_IMPORT}" == "true" ]]; then
  docker_compose restart "${N8N_SERVICE}" >/dev/null
  wait_for_healthy "${N8N_SERVICE}" 180
fi
```

Lý do restart:

- n8n đang chạy có thể chưa load lại schedule triggers sau khi import
- restart giúp active workflows được n8n runtime nhận lại từ database

Trong CI/CD, đây là bước thực dụng để tránh workflow đã active trong database nhưng scheduler chưa chạy.

## 13. Output Đúng Trông Như Thế Nào?

Khi chạy:

```bash
./scripts/n8n/import-workflows.sh
```

Bạn nên thấy:

```txt
Workflow manifest entries:
  - Daily Email Demo (daily-email-demo) from workflows/daily-email.workflow.json active=true
  - API Health Check Demo (api-health-check-demo) from workflows/api-health-check.workflow.json active=true
Imported workflow: Daily Email Demo (daily-email-demo, active=true)
Imported workflow: API Health Check Demo (api-health-check-demo, active=true)
```

n8n CLI có thể in thêm:

```txt
Importing 1 workflows...
Successfully imported 1 workflow.
```

Điều này bình thường vì script import từng file một. Quan trọng là phải có đủ dòng `Imported workflow:` cho từng workflow trong manifest.

## 14. Cách Thêm Workflow Mới

Ví dụ bạn muốn thêm workflow:

```txt
Customer Sync Demo
```

Bước 1: tạo file:

```txt
workflows/customer-sync.workflow.json
```

Bước 2: đảm bảo workflow JSON có:

```json
{
  "id": "customer-sync-demo",
  "name": "Customer Sync Demo",
  "active": true
}
```

Bước 3: thêm vào manifest:

```json
{
  "id": "customer-sync-demo",
  "name": "Customer Sync Demo",
  "file": "customer-sync.workflow.json",
  "active": true
}
```

Bước 4: chạy:

```bash
./scripts/n8n/import-workflows.sh
./scripts/n8n/verify.sh
```

## 15. Checklist Khi Debug

Nếu workflow không xuất hiện trong n8n UI:

1. Kiểm tra manifest:

```bash
cat workflows/workflows.manifest.json
```

2. Kiểm tra file tồn tại trên host:

```bash
ls -1 workflows
```

3. Kiểm tra container thấy file:

```bash
docker compose exec -T n8n sh -lc 'ls -1 /files/workflows'
```

4. Chạy import riêng:

```bash
./scripts/n8n/import-workflows.sh
```

5. Chạy verify:

```bash
./scripts/n8n/verify.sh
```

6. Refresh n8n UI.

## 16. Nguyên Tắc Cốt Lõi

Không hardcode danh sách workflow trong script.

Manifest là source of truth.

Workflow JSON nằm trong Git.

n8n database là nơi workflow được import vào runtime.

Script import phải rõ ràng, idempotent nhất có thể, và fail sớm khi file hoặc container mount bị sai.
