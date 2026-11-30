import { jsPDF } from "jspdf";

export interface InvoiceBookingData {
  booking_code: string;
  created_at: string;
  customer_name: string;
  address_snapshot: string;
  category_name: string;
  sub_service_name: string;
  worker_name?: string | null;
  visit_charge: number;
  approved_work_charge: number;
  materials_charge: number;
  discount_amount: number;
  gst_amount: number;
  tip_amount: number;
  total_amount: number;
  payment_method: string;
  payment_status: string;
  warranty_expires_at?: string | null;
}

/**
 * Generates and downloads a clean PDF tax invoice for a completed Hunar booking.
 */
export function downloadBookingInvoicePdf(booking: InvoiceBookingData): void {
  const doc = new jsPDF({ unit: "pt", format: "a4" });

  // Header band
  doc.setFillColor(17, 24, 39); // Charcoal Black #111827
  doc.rect(0, 0, 595, 86, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22);
  doc.setFont("helvetica", "bold");
  doc.text("Hunar", 40, 42);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("Your Neighbour, On Demand | Service Tax Invoice", 40, 62);
  doc.text(`Invoice #${booking.booking_code}`, 430, 42);
  doc.text(`Date: ${new Date(booking.created_at).toLocaleDateString("en-IN")}`, 430, 60);

  // Customer & Job summary
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.text("Billed To:", 40, 120);
  doc.setFont("helvetica", "normal");
  doc.text(booking.customer_name, 40, 138);
  doc.text(doc.splitTextToSize(booking.address_snapshot, 250), 40, 154);

  doc.setFont("helvetica", "bold");
  doc.text("Service Details:", 330, 120);
  doc.setFont("helvetica", "normal");
  doc.text(`Category: ${booking.category_name}`, 330, 138);
  doc.text(`Service: ${booking.sub_service_name}`, 330, 154);
  doc.text(`Technician: ${booking.worker_name || "Assigned Hunar"}`, 330, 170);

  // Line items table
  let y = 220;
  doc.setFillColor(241, 245, 249);
  doc.rect(40, y, 515, 26, "F");
  doc.setFont("helvetica", "bold");
  doc.text("Description", 52, y + 17);
  doc.text("Amount (INR)", 470, y + 17);

  y += 42;
  doc.setFont("helvetica", "normal");
  const rows: Array<[string, number]> = [
    ["Fixed Visit & Inspection Charge", booking.visit_charge],
    ["Customer-Approved Work Charge", booking.approved_work_charge],
    ["Itemised Materials / Spare Parts", booking.materials_charge],
    ["Promo / Coupon Discount", -booking.discount_amount],
    ["GST (5%)", booking.gst_amount],
    ["Tip to Technician", booking.tip_amount],
  ];

  for (const [label, amt] of rows) {
    if (amt === 0 && label.includes("Discount")) continue;
    doc.text(label, 52, y);
    doc.text(`${amt < 0 ? "-" : ""}Rs. ${Math.abs(amt)}`, 480, y);
    y += 24;
  }

  doc.setDrawColor(203, 213, 225);
  doc.line(40, y, 555, y);
  y += 26;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("Total Paid", 52, y);
  doc.text(`Rs. ${booking.total_amount}`, 475, y);

  y += 32;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(
    `Payment Method: ${booking.payment_method.toUpperCase()} (${booking.payment_status.toUpperCase()})`,
    40,
    y
  );
  if (booking.warranty_expires_at) {
    y += 18;
    doc.setTextColor(22, 163, 74); // Success Green #16A34A
    doc.text(
      `30-Day Hunar Service Warranty valid until ${new Date(booking.warranty_expires_at).toLocaleDateString("en-IN")}`,
      40,
      y
    );
  }

  doc.setTextColor(100, 116, 139);
  doc.setFontSize(9);
  doc.text("Thank you for supporting verified neighbourhood technicians on Hunar.", 40, 780);

  doc.save(`Hunar-Invoice-${booking.booking_code}.pdf`);
}
