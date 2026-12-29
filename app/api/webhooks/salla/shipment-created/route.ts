import { captureSupplementShipment } from '@/app/lib/shortages/supplement';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  sendPrintJob,
  PRINTNODE_LABEL_PAPER_NAME,
  PRINTNODE_DEFAULT_DPI,
  PRINTNODE_LABEL_PRINTER_ID,
  getLabelPrinterSizing,
} from '@/app/lib/printnode';
import { log } from '@/app/lib/logger';
import { printCommercialInvoiceIfInternational } from '@/app/lib/international-printing';
import { extractSallaTrackingNumber, extractTrackingFromShipment } from '@/app/lib/salla-shipment';
import { maybeNotifyReturnLabelCreated } from '@/app/lib/returns/return-label-notification';
import { voidLateLabelOfCancelledRequest } from '@/app/lib/returns/return-label-void';
import { enqueueCustomerJourneyEvent } from '@/app/lib/customer-journey-notifications';

export const runtime = 'nodejs';

// Warehouse staff print labels manually from the app, so webhook auto-printing
// stays off. Flip to true to restore automatic printing on shipment creation.
const WEBHOOK_AUTO_PRINT_ENABLED = false;

/**
 * POST /api/webhooks/salla/shipment-created
 * Webhook handler for Salla's shipment.created event (legacy alias:
 * order.shipment.created; order.updated payloads are accepted too)
 * Documentation: https://docs.salla.dev/433804m0
 *
 * This webhook fires AFTER Salla has created the shipment with the courier (SMSA/Aramex/DHL)
 * We receive the shipment details including tracking number and label URL
 */
export async function POST(request: NextRequest) {
  try {
    log.info('Received shipment webhook from Salla');

    // Parse webhook payload
    const payload = await request.json();

    const supportedEvents = ['shipment.created', 'order.shipment.created', 'order.updated'];
    const eventType = payload.event;
    const isOrderUpdatedEvent = eventType === 'order.updated';
    // Salla's live shipment webhook is named `shipment.created` and carries the
    // shipment object directly in `data`; the legacy `order.shipment.created`
    // shape nests it under an order payload. Normalize both below.
    const isShipmentEvent = eventType === 'shipment.created';
    log.info('Webhook payload received', {
      event: eventType,
      merchant: payload.merchant,
      orderId: payload.data?.reference_id ?? payload.data?.order_id,
    });

    // Validate webhook event type
    if (!supportedEvents.includes(payload.event)) {
      log.warn('Invalid webhook event type', { event: payload.event });
      return NextResponse.json(
        { success: false, error: 'Invalid event type' },
        { status: 400 }
      );
    }

    // Extract data from webhook payload (following Salla's structure)
    const data = payload.data;
    const merchantId = payload.merchant?.toString();

    if (!data || !merchantId) {
      log.error('Missing required data in webhook', { hasData: !!data, hasMerchant: !!merchantId });
      return NextResponse.json(
        { success: false, error: 'Missing data or merchant' },
        { status: 400 }
      );
    }

    // Extract shipment information
    const orderIdFromPayload = isShipmentEvent
      ? (data.order_id ? data.order_id.toString() : null)
      : (data.id ? data.id.toString() : null);
    const referenceIdValue = isShipmentEvent
      ? data.order_reference_id ?? data.order_number ?? data.reference_id ?? null
      : data.reference_id ?? data.referenceId ?? data.reference ?? null;
    const referenceId = referenceIdValue ? referenceIdValue.toString() : orderIdFromPayload ?? '';
    const shipmentsArray = Array.isArray(data.shipments) ? data.shipments : [];
    const fallbackShipment = shipmentsArray.find((shipment: any) => shipment?.label?.url) || shipmentsArray[0] || {};
    const shipmentInfo = isShipmentEvent ? data : data.shipping?.shipment || fallbackShipment || {};
    const receiver = data.shipping?.receiver || shipmentInfo.receiver || shipmentInfo.ship_to || {};
    const shippingCompany = data.shipping?.company || shipmentInfo.courier_name || shipmentInfo.courier || shipmentInfo.courierName || 'Unknown';
    const trackingLink = shipmentInfo.tracking_link || shipmentInfo.trackingLink || shipmentInfo.tracking_url || '';
    const shipmentUrl =
      shipmentInfo.label?.url ||
      shipmentInfo.label_url ||
      shipmentInfo.labelUrl ||
      (typeof shipmentInfo.label === 'string' ? shipmentInfo.label : null); // PDF URL for the shipping label
    const shipmentReference =
      (data.shipping?.shipment_reference || shipmentInfo.shipment_reference || shipmentInfo.reference || shipmentInfo.reference_id || '')?.toString() || '';
    const city = data.shipping?.address?.city || shipmentInfo.ship_to?.city || '';
    const statusRaw = shipmentInfo.status ?? data.status;
    const status =
      typeof statusRaw === 'string' ? statusRaw : statusRaw?.name || statusRaw?.slug || 'created';
    // A return shipment's label is for the customer, not the warehouse printer.
    const isReturnShipment = /return|reverse|مرتجع|استرجاع/i.test(String(shipmentInfo.type ?? data.type ?? ''));
    const trackingNumberValue =
      extractTrackingFromShipment(shipmentInfo) ||
      extractSallaTrackingNumber(data) ||
      shipmentReference ||
      trackingLink ||
      '';

    log.info('Processing shipment webhook payload', {
      referenceId,
      eventType,
      shipmentId: shipmentInfo.id,
      shippingCompany,
      trackingLink,
      hasLabelUrl: !!shipmentUrl,
    });

    // Find the order in our database
    let orderId: string | null = null;
    let storedOrderSnapshot: any = null;
    try {
      const lookupConditions: Record<string, string>[] = [];
      if (orderIdFromPayload) lookupConditions.push({ orderId: orderIdFromPayload });
      if (referenceId) lookupConditions.push({ referenceId });
      if (referenceId) lookupConditions.push({ orderNumber: referenceId });

      const sallaOrder = await prisma.sallaOrder.findFirst({
        where: {
          merchantId,
          ...(lookupConditions.length ? { OR: lookupConditions } : {}),
        },
      });

      if (sallaOrder) {
        orderId = sallaOrder.orderId;
        storedOrderSnapshot = sallaOrder;
      } else {
        log.warn('Order not found in database', { referenceId, merchantId });
      }
    } catch (dbError) {
      log.error('Error finding order', { error: dbError });
    }

    const resolvedOrderId =
      orderId ||
      orderIdFromPayload ||
      referenceId ||
      shipmentReference ||
      shipmentInfo.order_number?.toString() ||
      shipmentInfo.order_id?.toString() ||
      trackingNumberValue ||
      shipmentInfo.id?.toString() ||
      '';

    if (!resolvedOrderId) {
      log.error('Unable to resolve order ID for shipment payload', {
        merchantId,
        referenceId,
      });
      return NextResponse.json(
        { success: false, error: 'Missing order identifier' },
        { status: 400 }
      );
    }

    // The second waybill of an incomplete order must not replace the first one.
    if (
      !isReturnShipment &&
      (await captureSupplementShipment({
        merchantId,
        orderId: resolvedOrderId,
        shipmentId: shipmentInfo.id,
        tracking: trackingNumberValue,
        labelUrl: shipmentUrl,
        courier: shippingCompany,
      }))
    ) {
      return NextResponse.json({ success: true, message: 'supplementary_shipment' });
    }

    let storedShipment: any = null;
    let alreadyPrinted = false;

    // Store shipment info in database
    try {
      storedShipment = await prisma.sallaShipment.upsert({
        where: {
          merchantId_orderId: {
            merchantId,
            orderId: resolvedOrderId,
          },
        },
        create: {
          merchantId,
          orderId: resolvedOrderId,
          orderNumber: referenceId || resolvedOrderId,
          trackingNumber: trackingNumberValue,
          courierName: shippingCompany || 'Unknown',
          courierCode: (shippingCompany || '').toString().toLowerCase().replace(/\s+/g, '_'),
          status,
          labelUrl: shipmentUrl || undefined,
          shipmentData: {
            shipment_id: shipmentInfo.id,
            tracking_link: trackingLink,
            tracking_number: trackingNumberValue,
            label_url: shipmentUrl,
            receiver_name: receiver.name,
            receiver_phone: receiver.phone,
            city,
            shipment_reference: shipmentReference,
            raw_payload: data,
          } as any,
        },
        update: {
          trackingNumber: trackingNumberValue,
          courierName: shippingCompany || 'Unknown',
          courierCode: (shippingCompany || '').toString().toLowerCase().replace(/\s+/g, '_'),
          status,
          labelUrl: shipmentUrl || undefined,
          shipmentData: {
            shipment_id: shipmentInfo.id,
            tracking_link: trackingLink,
            tracking_number: trackingNumberValue,
            label_url: shipmentUrl,
            receiver_name: receiver.name,
            receiver_phone: receiver.phone,
            city,
            shipment_reference: shipmentReference,
            raw_payload: data,
          } as any,
        },
      });

      alreadyPrinted =
        storedShipment.labelPrinted ||
        (storedShipment.printCount ?? 0) > 0 ||
        Boolean((storedShipment.shipmentData as any)?.labelPrinted);

      log.info('Shipment stored in database', {
        referenceId,
        orderId: resolvedOrderId,
        trackingNumber: trackingNumberValue,
        hasLabelUrl: !!shipmentUrl,
      });

      if (!isOrderUpdatedEvent && !isReturnShipment) {
        await enqueueCustomerJourneyEvent({
          event: eventType,
          merchantId,
          order: (storedOrderSnapshot?.rawOrder as any) || {
            id: resolvedOrderId,
            reference_id: referenceId,
            customer: {
              name: receiver.name,
              mobile: receiver.phone,
            },
          },
          data,
          status: 'shipped',
        });
      }
    } catch (dbError) {
      log.error('Failed to store shipment in database', {
        referenceId,
        error: dbError,
      });
      alreadyPrinted = false;
    }

    // Outside the storage try/catch on purpose: a failed shipment upsert used to
    // swallow the customer's return waybill message under a "failed to store
    // shipment" log line.
    //
    // Only the shipment-create events carry a freshly issued label; order.updated
    // payloads are re-deliveries of order state and must not trigger a re-send.
    // A waybill for a request the customer already cancelled: void it.
    // Only a real waybill number, not the reference/link fallbacks above.
    const returnAwb = isReturnShipment ? extractTrackingFromShipment(shipmentInfo) || extractSallaTrackingNumber(data) : null;
    if (returnAwb) {
      await voidLateLabelOfCancelledRequest({
        merchantId,
        orderIds: [orderId, orderIdFromPayload, referenceId],
        trackingNumber: String(returnAwb),
      });
    }

    if (!isOrderUpdatedEvent) {
      const returnLabelNotification = await maybeNotifyReturnLabelCreated({
        merchantId,
        orderId: resolvedOrderId,
        orderNumber: referenceId || resolvedOrderId,
        labelUrl: shipmentUrl,
        trackingNumber: trackingNumberValue,
        shipmentData: data,
        source: 'salla-shipment-created-webhook',
      });

      if (returnLabelNotification.status !== 'skipped') {
        log.info('Return label notification result from shipment webhook', {
          referenceId,
          orderId: resolvedOrderId,
          result: returnLabelNotification.status,
          reason: returnLabelNotification.reason,
          returnRequestId: returnLabelNotification.returnRequestId,
        });
      }
    }

    // Send label to PrintNode if URL is available
    if (!shipmentUrl) {
      log.warn('No label URL available for printing', { referenceId, orderId: resolvedOrderId });
    } else if (alreadyPrinted) {
      log.info('Label already printed - skipping PrintNode request', {
        referenceId,
        orderId: resolvedOrderId,
        printCount: storedShipment?.printCount,
      });
    } else if (isOrderUpdatedEvent) {
      log.info('Skipping PrintNode request for order.updated webhook payload', {
        referenceId,
        orderId: resolvedOrderId,
      });
    } else if (isReturnShipment) {
      log.info('Skipping PrintNode request for return shipment label', {
        referenceId,
        orderId: resolvedOrderId,
      });
    } else if (!WEBHOOK_AUTO_PRINT_ENABLED) {
      log.info('Label auto-print disabled - warehouse prints manually', {
        referenceId,
        orderId: resolvedOrderId,
      });
    } else {
      if (!storedShipment) {
        log.warn('Proceeding with label print even though shipment was not stored', {
          referenceId,
          orderId: resolvedOrderId,
        });
      }

      try {
        log.info('Sending label to PrintNode', {
          referenceId,
          orderId: resolvedOrderId,
          labelUrl: shipmentUrl,
        });

        const labelPrinterId = PRINTNODE_LABEL_PRINTER_ID;
        const labelPrinterSizing = getLabelPrinterSizing(labelPrinterId);
        const labelPaperName = labelPrinterSizing.paperSizeMm
          ? undefined
          : labelPrinterSizing.paperName ?? PRINTNODE_LABEL_PAPER_NAME;

        const printResult = await sendPrintJob({
          title: `Shipment Label - Order ${referenceId || resolvedOrderId}`,
          contentType: 'pdf_uri',
          content: shipmentUrl,
          copies: 1,
          ...(labelPaperName ? { paperName: labelPaperName } : {}),
          ...(labelPrinterSizing.paperSizeMm ? { paperSizeMm: labelPrinterSizing.paperSizeMm } : {}),
          ...(labelPrinterSizing.printOptions ? { printOptions: labelPrinterSizing.printOptions } : {}),
          printerId: labelPrinterId,
          fitToPage: labelPrinterSizing.fitToPage ?? false,
          dpi: PRINTNODE_DEFAULT_DPI,
          rotate: 0,
        });

        if (printResult.success) {
          if (storedShipment?.id) {
            await prisma.sallaShipment.update({
              where: { id: storedShipment.id },
              data: {
                labelPrinted: true,
                labelPrintedAt: new Date(),
                labelPrintedBy: 'system',
                labelPrintedByName: 'Salla webhook',
                labelUrl: shipmentUrl,
                printJobId: printResult.jobId ? String(printResult.jobId) : storedShipment.printJobId,
                printCount: (storedShipment.printCount ?? 0) + 1,
              },
            });
          }

          log.info('Label sent to PrintNode successfully', {
            referenceId,
            orderId: resolvedOrderId,
            jobId: printResult.jobId,
          });

          await printCommercialInvoiceIfInternational({
            orderId: resolvedOrderId,
            orderNumber: referenceId || resolvedOrderId,
            merchantId,
            source: 'shipment-webhook',
          });
        } else {
          log.error('Failed to send label to PrintNode', {
            referenceId,
            orderId: resolvedOrderId,
            error: printResult.error,
          });
        }
      } catch (printError) {
        log.error('Error sending label to PrintNode', {
          referenceId,
          orderId: resolvedOrderId,
          error: printError,
        });
      }
    }

    // Return success response to Salla
    return NextResponse.json({
      success: true,
      message: 'Shipment processed successfully',
    });

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const errorStack = error instanceof Error ? error.stack : '';

    log.error('Error in shipment.creating webhook', {
      error: errorMessage,
      stack: errorStack,
    });

    // Return error response to Salla
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error while creating shipment',
      },
      { status: 500 }
    );
  }
}
