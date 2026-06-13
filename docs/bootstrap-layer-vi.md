# Bootstrap Layer

Bootstrap layer là lớp khởi tạo deployment. Nó không phải là workflow n8n. Nó là lớp script đứng giữa Git repository, Docker runtime, và n8n database để đảm bảo n8n instance có đúng credentials và workflows mong muốn.

File chính:

```txt
scripts/n8n/bootstrap.sh
```

Flow tổng quát:

```txt
Kiểm tra containers
    |
Chờ services healthy
    |
Apply config/n8n/data-tables.json
    |
Import credentials
    |
Import workflows
    |
Validate các workflow trong manifest tồn tại và có active state đúng
    |
In deployment summary
```

## 1. Fail Fast

`bootstrap.sh` bắt đầu bằng:

```bash
set -Eeuo pipefail
```

Ý nghĩa:

- `-e`: dừng script ngay khi một command bị lỗi.
- `-u`: lỗi nếu dùng biến chưa được set.
- `-o pipefail`: nếu một command trong pipeline lỗi, cả pipeline bị xem là lỗi.
- `-E`: giữ hành vi error trong functions và subshells.

Với deployment script, đây là nguyên tắc quan trọng. Nếu có lỗi, script nên dừng rõ ràng thay vì tiếp tục chạy trong trạng thái nửa thành công, nửa thất bại.

## 2. Chặn Git Bash Đổi Đường Dẫn

Trên Windows Git Bash, các đường dẫn Linux trong container có thể bị rewrite ngoài ý muốn.

Ví dụ:

```txt
/files/workflows/daily-email.workflow.json
```

có thể bị đổi thành:

```txt
C:/Program Files/Git/files/workflows/daily-email.workflow.json
```

Vì vậy scripts có:

```bash
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"
```

Điều này quan trọng vì `/files/workflows/...` và `/tmp/...` là đường dẫn bên trong container n8n, không phải đường dẫn trên Windows host.

## 3. Cấu Hình Mặc Định

Script định nghĩa default values theo kiểu:

```bash
WORKFLOW_MANIFEST="${WORKFLOW_MANIFEST:-workflows/workflows.manifest.json}"
CONTAINER_WORKFLOW_DIR="${CONTAINER_WORKFLOW_DIR:-/files/workflows}"
IMPORT_CREDENTIALS="${IMPORT_CREDENTIALS:-true}"
```

Ý nghĩa:

- Nếu environment variable đã tồn tại thì dùng giá trị đó.
- Nếu chưa có thì dùng giá trị mặc định.

Ví dụ override:

```bash
IMPORT_CREDENTIALS=false ./scripts/n8n/bootstrap.sh
```

Pattern này giúp script dễ chạy local nhưng vẫn linh hoạt trong CI/CD.

## 4. Luôn Chạy Từ Repo Root

Script tìm thư mục của chính nó, sau đó chuyển về repository root:

```bash
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"
```

Mục đích là tránh lỗi relative path. Bạn có thể chạy script từ project root, từ thư mục khác, hoặc từ CI, và script vẫn resolve đúng file trong project.

## 5. Docker Compose Wrapper

Script dùng helper function:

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

Hàm này hỗ trợ cả Docker Compose v2:

```bash
docker compose
```

và lệnh standalone cũ:

```bash
docker-compose
```

## 6. Kiểm Tra Trạng Thái Container

Bootstrap script kiểm tra các service cần thiết:

```bash
container_id
container_state
container_health
wait_for_healthy
```

Nó validate:

- container n8n tồn tại
- container Postgres tồn tại
- n8n đang running
- Postgres healthy
- n8n healthy

Deployment sẽ không tiếp tục cho đến khi cả hai service sẵn sàng.

Điều này tránh race condition, ví dụ import workflow trước khi n8n kết nối Postgres xong.

## 7. Tạo n8n Data Tables

Việc tạo Data Tables được tách sang:

```txt
scripts/n8n/create-data-tables.sh
```

Script đọc file:

```txt
config/n8n/data-tables.json
```

Shell script copy tạm `scripts/n8n/apply-n8n-data-tables.js` vào container n8n. Helper này khởi tạo backend modules và dùng chính `DataTableService` của n8n để:

- Table chưa tồn tại thì tạo mới.
- Column còn thiếu thì thêm mới.
- Column đã tồn tại thì kiểm tra đúng type.
- Không tự xóa table hoặc column ngoài manifest.

Muốn thêm table mới chỉ cần thêm một object vào mảng `tables` trong file JSON. Không cần API key, không tạo hoặc import workflow bootstrap, và không ghi SQL trực tiếp.

Helper được xóa khỏi container sau khi chạy xong. Vì helper dùng module có sẵn trong image n8n, nên pin `N8N_IMAGE` và chạy lại bootstrap/verify khi nâng cấp n8n.

## 8. Import Credential

Credential import được tách sang:

```txt
scripts/n8n/import-credentials.sh
```

Script đó làm các việc:

1. Kiểm tra SMTP environment variables bên trong container n8n.
2. Tạo file credential JSON tạm thời bên trong container.
3. Thêm SMTP credential data với type `smtp`.
4. Thêm Header Auth credential data với type `httpHeaderAuth`.
5. Chạy `n8n import:credentials`.
6. Xóa file tạm.

Ý tưởng quan trọng:

```txt
Cấu trúc credential được tự động hóa.
Credential secrets không được commit vào Git.
```

Workflow chỉ reference credential name:

```txt
smtp-hr-bot
```

Project cũng import một Header Auth credential:

```txt
header-auth-demo
```

Còn SMTP password thật và Header Auth value thật thì đến từ environment variables.

Nếu chỉ muốn demo mà chưa có SMTP thật, có thể chạy:

```bash
ALLOW_PLACEHOLDER_SMTP=true ALLOW_PLACEHOLDER_HEADER_AUTH=true ./scripts/n8n/bootstrap.sh
```

Lệnh này tạo credential records với placeholder values. Workflow và credentials có thể được import và verify về mặt cấu trúc, nhưng các node dùng credentials đó sẽ không authenticate được với service thật.

## 9. Import Workflow

Workflow import được tách sang:

```txt
scripts/n8n/import-workflows.sh
```

Script này đọc:

```txt
workflows/workflows.manifest.json
```

và import từng workflow file được liệt kê trong:

```txt
/files/workflows
```

Với mỗi workflow, script apply trạng thái publish từ manifest:

```bash
n8n publish:workflow --id=<workflow-id>
n8n unpublish:workflow --id=<workflow-id>
```

Sau khi import và activate, script restart n8n để schedule triggers đang active được load lại từ database.

## 10. Validate Sau Khi Import

Bootstrap không chỉ tin rằng command import đã chạy là thành công.

Nó export từng workflow trong manifest ngược lại từ n8n:

```bash
n8n export:workflow --id=<workflow-id>
```

Sau đó kiểm tra:

- workflow tồn tại
- workflow name khớp manifest
- active state khớp manifest

Đây là best practice trong CI/CD. Deployment script nên verify final state, không chỉ chạy command.

## 11. Deployment Summary

Cuối cùng, bootstrap in summary:

```txt
Deployment summary
  Workflow manifest: workflows/workflows.manifest.json
  SMTP Credential: smtp-hr-bot
  Header Auth Credential: header-auth-demo
  Data Table manifest: config/n8n/data-tables.json
  Status: workflows imported and validated
  n8n URL: http://localhost:5678
```

Summary giúp người vận hành thấy kết quả deployment rõ ràng.

## Cách Nghĩ Khi Mở Rộng

Với hai workflows, bootstrap hiện tại vẫn có chủ đích đơn giản để dễ hiểu.

Khi thêm nhiều workflows, bootstrap layer nên tiến hóa theo hướng:

```txt
Import tất cả required credentials trước
Import tất cả workflows sau
Activate các workflows cần chạy
Validate mọi workflow mong đợi
In một deployment summary
```

Các cải tiến có thể làm sau:

- Thêm credential manifest file liệt kê expected credential names.
- Cho `verify.sh` validate nhiều workflows.
- Thêm activation rules theo từng environment.
- Thêm dry-run validation trước khi import.

Nguyên tắc cốt lõi:

```txt
Bootstrap phải làm deployment reproducible.
Verify phải chứng minh deployment đã thành công.
```
