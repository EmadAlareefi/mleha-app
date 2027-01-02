# Complaints API (Maleha integration)

The page is `/complaints` (service key `complaints`). The Maleha integration records complaints with a Bearer key:

```
Authorization: Bearer $COMPLAINTS_API_KEY
```

Two keys are accepted: `COMPLAINTS_API_KEY`, and the `EXPENSES_API_KEY` Maleha already uses for expenses, so no new key is needed.

| Request | What it does |
|---|---|
| `GET /api/complaints?days=90&status=new` | List |
| `GET /api/complaints?order=306870705` | Every complaint on one order, whatever its date |
| `POST /api/complaints` | Record a complaint |
| `GET /api/complaints/:id` | One complaint with its edit log |
| `PATCH /api/complaints/:id` | Edit a complaint |
| `POST /api/complaints/:id/attachments` | Add files |
| `GET /api/complaints/files/:fileId` | Download an uploaded file |
| `GET /api/complaints/order-lookup?ref=` | Customer and products of an order |
| `GET`, `POST /api/complaints/shipments` | Shipment problems |
| `PATCH /api/complaints/shipments/:id` | Edit an employee's shipment report |

A wrong key returns `401` JSON on every path under `/api/complaints`, never a login redirect. A valid key on a staff action (review, archive) returns `403`. Nothing can be deleted: admins archive a complaint from the page and can restore it.

## POST /api/complaints

```json
{
  "externalId": "maleha-8f2c1",
  "orderNumber": "2043381",
  "sku": "7771-07",
  "size": "L",
  "category": "size",
  "severity": "normal",
  "request": "استبدال",
  "description": "المقاس L أضيق من المعتاد وتطلب استبداله بـ XL.",
  "reportedBy": "سارة",
  "tags": ["مقاس صغير", "#لون مختلف"],
  "attachments": ["https://…/photo.jpg", { "type": "audio", "url": "https://…/voice" }]
}
```

| Field | Required | Notes |
|---|---|---|
| `description` | yes | Up to 5000 characters |
| `category` | yes | `defect` عيب في المنتج, `size` مقاس لا يناسب, `photo` اختلاف عن الصورة, `missing` طلب ناقص أو خاطئ, `refund` استرجاع أو استرداد, `staff` تعامل الموظفين, `other` أخرى. The Arabic name is also accepted. `ship` is refused: send delivery problems to `/api/complaints/shipments` |
| `orderNumber` or `customerPhone` | at least one | With the order number, the customer name, phone and city come from the synced Salla order |
| `customerName`, `customerCity` | no | Used when there is no order, or to override the order's values |
| `sku` | no | The product name and photo come from Salla. Complaints are counted per Salla product, so every size of one dress counts together |
| `size`, `request`, `shipmentRef`, `reportedBy` | no | `reportedBy` is the employee who heard the complaint |
| `severity` | no | `urgent`, `normal` (default) or `low` |
| `tags` | no | Up to 10 short labels (≤40 characters each, a leading `#` is dropped). Shown as «وسوم مليحة» filters on the page |
| `attachments` | no | Up to 20 `https://` URLs, or `{type, url}` with type `image`, `audio`, `video` or `file`. The type is guessed from the file extension when it is left out |
| `externalId` | no | Your id. Sending the same id again returns `409`, so retries are safe |
| `complaintDate` | no | ISO time. Defaults to now |

Unknown fields return `400`.

Response `201`: `{ complaint, alert }`. `alert.status` is one of:
- `none`: below the limit
- `sent`: the WhatsApp alert went out
- `already_sent`: an alert went out in the last 30 days
- `not_configured`: no phone number or template is set
- `failed`

### Example

```http
POST /api/complaints
Authorization: Bearer <key>
Content-Type: application/json

{"externalId": "maleha-1", "orderNumber": "306870705", "sku": "7771-07", "size": "L", "category": "defect", "description": "الخياطة مفتوحة", "reportedBy": "سارة"}
```

Response `201`:

```json
{
  "complaint": {
    "id": "cmyebsgmg0000rzuvpt73fi0m",
    "externalId": "maleha-1",
    "orderNumber": "306870705",
    "customerName": "عميلة أولى",
    "customerPhone": "+966500000001",
    "customerCity": "جدة",
    "sku": "7771-07",
    "sallaProductId": null,
    "productName": "فستان تجريبي",
    "productImageUrl": null,
    "size": "L",
    "category": "defect",
    "severity": "normal",
    "request": null,
    "description": "الخياطة مفتوحة",
    "shipmentRef": null,
    "attachments": [],
    "reportedBy": "سارة",
    "createdBy": "maleha",
    "source": "api",
    "status": "new",
    "reviewedBy": null,
    "reviewedAt": null,
    "reviewNote": null,
    "tags": [],
    "resolution": null,
    "resolutionGiven": null,
    "archivedAt": null,
    "archivedBy": null,
    "complaintDate": "2027-01-02T11:15:39.687Z",
    "createdAt": "2027-01-02T11:15:39.688Z"
  },
  "alert": {
    "status": "none"
  }
}
```

## PATCH /api/complaints/:id

Send any of `description`, `category`, `severity`, `request`, `sku`, `size`, `orderNumber`, `tags`, `attachments`. Fields left out stay as they are.

- `null` clears an optional field. `description` and `category` cannot be cleared; `severity: null` goes back to `normal`.
- A new `orderNumber` refreshes the customer's name, phone and city from Salla. An order Salla does not have returns `400`, so the complaint never keeps the wrong customer.
- A new `sku` refreshes the product.
- `tags` and `attachments` replace the whole list. To add a file, use the attachments route.
- `editedBy` is the employee's name for the edit log (default `maleha`).
- Errors: `400` with `field` naming the bad field, `404` unknown id, `409` archived complaint.
- The review, its note and the resolution cannot be changed with the key.

```http
PATCH /api/complaints/<id>
Authorization: Bearer <key>
Content-Type: application/json

{"description": "الخياطة مفتوحة من الجانب الأيمن", "editedBy": "سارة"}
```

Response `200`:

```json
{
  "complaint": {
    "id": "cmyebsgmg0000rzuvpt73fi0m",
    "externalId": "maleha-1",
    "orderNumber": "306870705",
    "customerName": "عميلة أولى",
    "customerPhone": "+966500000001",
    "customerCity": "جدة",
    "sku": "7771-07",
    "sallaProductId": null,
    "productName": "فستان تجريبي",
    "productImageUrl": null,
    "size": "L",
    "category": "defect",
    "severity": "normal",
    "request": null,
    "description": "الخياطة مفتوحة من الجانب الأيمن",
    "shipmentRef": null,
    "attachments": [],
    "reportedBy": "سارة",
    "createdBy": "maleha",
    "source": "api",
    "status": "reviewed",
    "reviewedBy": null,
    "reviewedAt": null,
    "reviewNote": null,
    "tags": [],
    "resolution": "proc",
    "resolutionGiven": null,
    "archivedAt": null,
    "archivedBy": null,
    "complaintDate": "2025-01-01T00:00:00.000Z",
    "createdAt": "2027-01-02T11:15:39.688Z"
  }
}
```

A bad field:

```http
PATCH /api/complaints/<id>
Authorization: Bearer <key>
Content-Type: application/json

{"category": "bad"}
```

Response `400`:

```json
{
  "error": "فئة غير معروفة: bad. المسموح: defect, size, photo, missing, refund, staff, other",
  "field": "category"
}
```

## POST /api/complaints/:id/attachments

`multipart/form-data` with one or more `file` parts and an optional `editedBy`. Images, PDF, audio and video, up to 4 MB per request and 20 attachments per complaint. The type is read from the file's content. Sending the same file again does not add it twice.

An uploaded attachment has a relative `url`; request it on the app's domain with the same key.

```http
POST /api/complaints/<id>/attachments
Authorization: Bearer <key>
Content-Type: multipart/form-data

file=@photo.png
```

Response `201`:

```json
{
  "complaint": {
    "id": "cmyebsgmg0000rzuvpt73fi0m",
    "externalId": "maleha-1",
    "orderNumber": "306870706",
    "customerName": "عميلة ثانية",
    "customerPhone": "+966500000002",
    "customerCity": "الرياض",
    "sku": "7771-07",
    "sallaProductId": null,
    "productName": "فستان تجريبي",
    "productImageUrl": null,
    "size": "S",
    "category": "defect",
    "severity": "normal",
    "request": "استبدال",
    "description": "الخياطة مفتوحة من الجانب الأيمن",
    "shipmentRef": null,
    "attachments": [
      {
        "url": "/api/complaints/files/cmyebsgt10006rzuvqskt52ca",
        "name": "photo1.png",
        "type": "image"
      }
    ],
    "reportedBy": "سارة",
    "createdBy": "maleha",
    "source": "api",
    "status": "reviewed",
    "reviewedBy": null,
    "reviewedAt": null,
    "reviewNote": null,
    "tags": [],
    "resolution": "solved",
    "resolutionGiven": "استبدال",
    "archivedAt": null,
    "archivedBy": null,
    "complaintDate": "2025-01-01T00:00:00.000Z",
    "createdAt": "2027-01-02T11:15:39.688Z"
  }
}
```

## GET /api/complaints/order-lookup?ref=

```http
GET /api/complaints/order-lookup?ref=306870705
Authorization: Bearer <key>
```

Response `200`:

```json
{
  "order": {
    "orderId": "9001",
    "orderNumber": "306870705",
    "customerName": "عميلة أولى",
    "customerPhone": "+966500000001",
    "customerCity": "جدة",
    "items": [
      {
        "sku": "7771-07",
        "name": "فستان تجريبي"
      }
    ]
  }
}
```

## GET /api/complaints?order=

Archived complaints are left out.

```http
GET /api/complaints?order=306870705
Authorization: Bearer <key>
```

Response `200`:

```json
{
  "complaints": [
    {
      "id": "cmyebsgmg0000rzuvpt73fi0m",
      "externalId": "maleha-1",
      "orderNumber": "306870705",
      "customerName": "عميلة أولى",
      "customerPhone": "+966500000001",
      "customerCity": "جدة",
      "sku": "7771-07",
      "sallaProductId": null,
      "productName": "فستان تجريبي",
      "productImageUrl": null,
      "size": "L",
      "category": "defect",
      "severity": "normal",
      "request": null,
      "description": "الخياطة مفتوحة",
      "shipmentRef": null,
      "attachments": [],
      "reportedBy": "سارة",
      "createdBy": "maleha",
      "source": "api",
      "status": "reviewed",
      "reviewedBy": null,
      "reviewedAt": null,
      "reviewNote": null,
      "tags": [],
      "resolution": "proc",
      "resolutionGiven": null,
      "archivedAt": null,
      "archivedBy": null,
      "complaintDate": "2025-01-01T00:00:00.000Z",
      "createdAt": "2027-01-02T11:15:39.688Z"
    }
  ],
  "now": "2027-01-02T11:15:39.724Z"
}
```

## GET /api/complaints?days=90&status=new

Returns every unreviewed complaint plus all complaints from the last `days` days (1–365, default 90). Response: `{ complaints, threshold, now }`.

## POST /api/complaints/shipments

A delivery problem on a shipment (late, lost, damaged, "delivered" but not received…). Same Bearer key.

```json
{
  "trackingNumber": "AJA100021251659",
  "type": "notrecv",
  "description": "العميلة تقول إنها لم تستلم والشركة سجلت التسليم",
  "reportedBy": "سارة",
  "attachments": ["https://…/photo.jpg"],
  "externalId": "maleha-ship-4471"
}
```

| Field | Required | Notes |
|---|---|---|
| `trackingNumber` or `orderNumber` | one of them | The app finds the shipment (SMSA/AJEX waybill, or the order's latest shipment) |
| `description` | yes | What happened |
| `type` | no | `delay`, `lost`, `damage`, `notrecv`, `wrong`, `failed`, `rts`, `refuse`, `rude`, `cod`; or the Arabic name |
| `reportedBy`, `attachments`, `externalId` | no | As for complaints; a repeated `externalId` returns 409 |

Returns `201 {"issue": {...}}`. A report on a shipment the app already flagged is added to that issue and marks it «مؤكدة ببلاغ». Unknown shipment → 404.

`GET /api/complaints/shipments?days=120` lists the shipment issues.

### PATCH /api/complaints/shipments/:id

Corrects an employee's report: `description` and `type`, with `editedBy` for the log. `:id` is the issue id. When the shipment has more than one report, send `reportId`. Claim fields return `400`; an issue the app found by itself, with no report, returns `409`.

```http
PATCH /api/complaints/shipments/<id>
Authorization: Bearer <key>
Content-Type: application/json

{"description": "لم تصل حتى اليوم", "type": "notrecv", "editedBy": "سارة"}
```

Response `200`:

```json
{
  "issue": {
    "id": "cmyebsgzt000jrzuv5h40w86o",
    "trackingNumber": "290000000003",
    "carrier": "smsa",
    "orderNumber": "773",
    "customerName": "مستلمة",
    "customerPhone": "+966500000013",
    "destinationCity": "الرياض",
    "sentAt": "2026-12-25T11:15:40.000Z",
    "type": "notrecv",
    "rule": "لا حركة جديدة منذ 5 أيام",
    "autoDetected": true,
    "sources": [
      "سمسا",
      "مليحة"
    ],
    "detectedAt": "2027-01-02T11:15:40.154Z",
    "lastEventAt": "2026-12-28T11:15:40.000Z",
    "claimStatus": "new",
    "claimTicket": null,
    "claimAmount": null,
    "claimCompensation": null,
    "claimReply": null,
    "claimNote": null,
    "claimFiledAt": null,
    "claimRepliedAt": null,
    "dismissed": false,
    "reports": [
      {
        "id": "cmyebsh0s000krzuvgh9sro3s",
        "reportedBy": null,
        "text": "لم تصل حتى اليوم",
        "attachments": [],
        "createdBy": "maleha",
        "createdAt": "2027-01-02T11:15:40.204Z"
      }
    ]
  }
}
```

The app also checks every SMSA and AJEX shipment from the last 30 days each hour. It flags shipments returned to sender, not found (AJEX 809), with no new scan for 3+ days, with a failed delivery attempt, or later than the expected days for the city + 2.

## Product alert

When one product reaches the limit within 30 days, a Zoko template goes to the WhatsApp number. Both are set in `/settings` → «تنبيه الشكاوى»:

- `complaints_alert_threshold`: the limit, default 5
- `complaints_alert_phone`: the WhatsApp number
- `complaints_alert_template`: the Zoko template

Template variables, in order: product name, SKU, complaint count, days (30). At most one alert goes out per product every 30 days.
