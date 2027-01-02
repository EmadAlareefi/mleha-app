# Expenses API (Maleha integration)

`Authorization: Bearer $EXPENSES_API_KEY`. A wrong key returns `401` JSON.

| Request | What it does |
|---|---|
| `GET /api/expenses` | List. `limit` up to 1000 (default 100) and `offset`; repeat while `pagination.hasMore` is true. Filters: `from`, `to` (`YYYY-MM-DD`, Riyadh days), `category`, `status`, `externalId` |
| `POST /api/expenses` | Add an expense (always `pending`) |
| `PATCH /api/expenses/:id` | Edit, approve or reject |
| `POST /api/expenses/:id/attachments` | Add the invoice image or PDF |
| `GET /api/expenses/files/:fileId` | Download an attached file |

Deleting an expense needs a staff session.

## PATCH /api/expenses/:id

Send any of `amount`, `title`, `category`, `expenseDate`, `description`, `senderName`. Fields left out stay as they are, and the status never changes: an approved expense stays approved. `expenseDate` as `YYYY-MM-DD` means that day in Riyadh. `description: null` clears it.

`status` (`approved` or `rejected`) is a separate request; together with edits it returns `400`.

```http
PATCH /api/expenses/<id>
Authorization: Bearer <key>
Content-Type: application/json

{"amount": 150.5, "title": "بنزين السيارة", "category": "shipping", "expenseDate": "2027-01-02", "description": "تعديل"}
```

Response `200`:

```json
{
  "source": "api",
  "id": "cmyebsh2u000mrzuvvcrvhad7",
  "externalId": "e1",
  "merchantId": "default",
  "title": "بنزين السيارة",
  "description": "تعديل",
  "amount": "150.5",
  "currency": "SAR",
  "category": "shipping",
  "expenseDate": "2027-01-01T21:00:00.000Z",
  "attachments": null,
  "createdBy": "maleha",
  "createdAt": "2027-01-02T11:15:40.279Z",
  "updatedAt": "2027-01-02T11:15:40.300Z",
  "status": "approved",
  "approvedBy": "maleha",
  "approvedAt": "2027-01-02T11:15:40.289Z",
  "notes": null,
  "senderName": null
}
```

## POST /api/expenses/:id/attachments

`multipart/form-data` with one or more `file` parts: images or PDF, up to 4 MB per request and 10 per expense. Sending the same file again does not add it twice. The file's `url` is relative to the app's domain and needs the same key.

```http
POST /api/expenses/<id>/attachments
Authorization: Bearer <key>
Content-Type: multipart/form-data

file=@photo.png
```

Response `201`:

```json
{
  "source": "api",
  "id": "cmyebsh2u000mrzuvvcrvhad7",
  "externalId": "e1",
  "merchantId": "default",
  "title": "بنزين السيارة",
  "description": "تعديل",
  "amount": "150.5",
  "currency": "SAR",
  "category": "shipping",
  "expenseDate": "2027-01-01T21:00:00.000Z",
  "attachments": [
    {
      "id": "cmyebsh3y000nrzuvm2b93asy",
      "url": "/api/expenses/files/cmyebsh3y000nrzuvm2b93asy",
      "name": "photo7.png",
      "size": 71,
      "type": "image/png"
    }
  ],
  "createdBy": "maleha",
  "createdAt": "2027-01-02T11:15:40.279Z",
  "updatedAt": "2027-01-02T11:15:40.320Z",
  "status": "approved",
  "approvedBy": "maleha",
  "approvedAt": "2027-01-02T11:15:40.289Z",
  "notes": null,
  "senderName": null
}
```
