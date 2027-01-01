const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const config = require('../config/env');

const RECEIPTS_DIRECTORY = path.join(__dirname, '..', '..', 'public', 'receipts');
const LOGO_PATH = path.join(__dirname, '..', '..', 'public', 'images', 'wapify.png');

function safeReference(reference) {
  return String(reference || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '-');
}

async function createPaymentReceipt({
  reference,
  planName,
  amountKsh,
  currency,
  paidAt,
  expiresAt,
}) {
  await fs.promises.mkdir(RECEIPTS_DIRECTORY, { recursive: true });
  const filename = `wapify-receipt-${safeReference(reference)}.pdf`;
  const filePath = path.join(RECEIPTS_DIRECTORY, filename);
  const document = new PDFDocument({
    size: 'A4',
    margin: 42,
    bufferPages: true,
    autoFirstPage: true,
  });
  const output = fs.createWriteStream(filePath);

  document.pipe(output);

  const pageWidth = document.page.width;
  const contentWidth = pageWidth - (42 * 2);
  const paidDate = new Date(paidAt);
  const expiryDate = new Date(expiresAt);
  const formattedAmount = `${currency} ${Number(amountKsh).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  document.rect(0, 0, pageWidth, 116).fill('#0f172a');
  document.image(LOGO_PATH, 42, 28, { width: 58, height: 58 });
  document.font('Helvetica-Bold').fontSize(24).fillColor('#ffffff')
    .text('Wapify', 112, 34);
  document.font('Helvetica').fontSize(11).fillColor('#cbd5e1')
    .text('PAYMENT RECEIPT', 112, 66);

  document.roundedRect(42, 142, contentWidth, 54, 10).fill('#ecfdf5');
  document.font('Helvetica-Bold').fontSize(15).fillColor('#047857')
    .text('PAYMENT SUCCESSFUL', 58, 160);
  document.font('Helvetica').fontSize(10).fillColor('#475569')
    .text('Your Wapify plan is active.', 58, 181);

  document.font('Helvetica-Bold').fontSize(11).fillColor('#64748b')
    .text('AMOUNT PAID', 42, 222);
  document.font('Helvetica-Bold').fontSize(30).fillColor('#0f172a')
    .text(formattedAmount, 42, 242);

  const tableTop = 298;
  const rowHeight = 58;
  const details = [
    ['Plan', planName],
    ['Expiry date', expiryDate.toLocaleDateString('en-KE', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })],
    ['Payment date', paidDate.toLocaleString('en-KE', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })],
    ['Reference', reference],
  ];

  details.forEach(([label, value], index) => {
    const y = tableTop + (index * rowHeight);
    if (index % 2 === 0) {
      document.rect(42, y, contentWidth, rowHeight).fill('#f8fafc');
    }
    document.font('Helvetica-Bold').fontSize(9).fillColor('#64748b')
      .text(label.toUpperCase(), 58, y + 14, { width: 120 });
    document.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a')
      .text(String(value), 190, y + 14, {
        width: contentWidth - 164,
        align: 'right',
      });
  });

  document.moveTo(42, 544).lineTo(553, 544).strokeColor('#e2e8f0').stroke();
  document.font('Helvetica').fontSize(9).fillColor('#64748b')
    .text(
      'Keep this receipt for your records. This document confirms successful payment and plan activation.',
      42,
      560,
      { width: contentWidth, align: 'center' }
    );
  document.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a')
    .text('Thank you for choosing Wapify.', 42, 594, {
      width: contentWidth,
      align: 'center',
    });

  document.font('Helvetica').fontSize(8).fillColor('#94a3b8')
    .text('Wapify payment receipt', 42, 790, { width: contentWidth, align: 'center' });

  document.end();

  await new Promise((resolve, reject) => {
    output.on('finish', resolve);
    output.on('error', reject);
    document.on('error', reject);
  });

  const pdfHeader = await fs.promises.readFile(filePath, { encoding: 'utf8' });
  if (!pdfHeader.startsWith('%PDF-')) {
    throw new Error('Failed to create a valid payment receipt PDF.');
  }

  return {
    filename,
    filePath,
    url: `${config.baseUrl}/receipts/${encodeURIComponent(filename)}`,
  };
}

module.exports = { createPaymentReceipt };
