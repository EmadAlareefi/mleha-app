# Complaints API (Maleha integration)

The page is `/complaints` (service key `complaints`). The Maleha integration records complaints with a Bearer key:

```
Authorization: Bearer $COMPLAINTS_API_KEY
```

The key works only for `GET` and `POST` on exactly `/api/complaints`. A wrong key returns `401`. Reviewing and deleting complaints need a staff session.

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
| `category` | yes | `defect` عيب في المنتج, `size` مقاس لا يناسب, `photo` اختلاف عن الصورة, `ship` تأخر أو مشكلة في الشحن, `missing` طلب ناقص أو خاطئ, `refund` استرجاع أو استرداد, `staff` تعامل الموظفين, `other` أخرى. The Arabic name is also accepted. |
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

The app also checks every SMSA and AJEX shipment from the last 30 days each hour. It flags shipments returned to sender, not found (AJEX 809), with no new scan for 3+ days, with a failed delivery attempt, or later than the expected days for the city + 2.

## Product alert

When one product reaches the limit within 30 days, a Zoko template goes to the WhatsApp number. Both are set in `/settings` → «تنبيه الشكاوى»:

- `complaints_alert_threshold`: the limit, default 5
- `complaints_alert_phone`: the WhatsApp number
- `complaints_alert_template`: the Zoko template

Template variables, in order: product name, SKU, complaint count, days (30). At most one alert goes out per product every 30 days.
