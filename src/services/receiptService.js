const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const config = require('../config/env');

const RECEIPTS_DIRECTORY = path.join(__dirname, '..', '..', 'public', 'receipts');

function safeReference(reference) {
  return String(reference || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '-');
}

async function createPaymentReceipt({ reference, planName, amountKsh, currency, paidAt }) {
  await fs.promises.mkdir(RECEIPTS_DIRECTORY, { recursive: true });
  const filename = `wapify-receipt-${safeReference(reference)}.pdf`;
  const filePath = path.join(RECEIPTS_DIRECTORY, filename);
  const document = new PDFDocument({ size: 'A4', margin: 54 });
  const output = fs.createWriteStream(filePath);

  document.pipe(output);
  document.fontSize(24).fillColor('#0f172a').text('Wapify', { align: 'left' });
  document.moveDown(0.5);
  document.fontSize(18).fillColor('#0f172a').text('Payment Receipt');
  document.moveDown();
  document.fontSize(11).fillColor('#475569').text('Status: Successful');
  document.moveDown();

  const details = [
    ['Reference', reference],
    ['Plan', planName],
    ['Amount', `${currency} ${Number(amountKsh).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`],
    ['Paid', new Date(paidAt).toLocaleString()],
  ];
  for (const [label, value] of details) {
    document.font('Helvetica-Bold').fillColor('#334155').text(label);
    document.font('Helvetica').fillColor('#0f172a').text(String(value));
    document.moveDown(0.5);
  }

  document.moveDown();
  document.fontSize(10).fillColor('#64748b')
    .text('This receipt confirms successful payment and activation of the selected Wapify plan.');
  document.end();

  await new Promise((resolve, reject) => {
    output.on('finish', resolve);
    output.on('error', reject);
  });

  return {
    filename,
    filePath,
    url: `${config.baseUrl}/receipts/${encodeURIComponent(filename)}`,
  };
}

module.exports = { createPaymentReceipt };
