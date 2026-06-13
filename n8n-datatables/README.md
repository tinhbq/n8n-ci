# n8n Data Table Schemas

Mỗi Data Table được quản lý bằng một file `*.datatable.json` riêng. Chỉ các file được khai báo
trong `config/datatable-manifest.json` mới được bootstrap.

Ví dụ:

```json
{
  "schemaVersion": 1,
  "name": "orders",
  "columns": [
    {
      "name": "order_id",
      "type": "string"
    },
    {
      "name": "created_at",
      "type": "date"
    }
  ]
}
```

Sau đó thêm index vào manifest:

```json
{
  "key": "orders",
  "file": "orders.datatable.json",
  "environments": ["dev", "staging", "prod"]
}
```

Các column type được hỗ trợ:

- `string`
- `number`
- `boolean`
- `date`

Có thể thêm `projectIdEnv` vào file table khi bảng phải thuộc một project cụ thể:

```json
{
  "schemaVersion": 1,
  "name": "orders",
  "projectIdEnv": "ORDERS_PROJECT_ID",
  "columns": []
}
```

Runtime data không được export vào thư mục này. Bootstrap chỉ quản lý tên bảng và schema cột.
