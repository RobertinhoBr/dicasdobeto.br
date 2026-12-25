const QRCode = require('qrcode');

/**
 * Remove acentos e caracteres especiais para compatibilidade com padrão EMVCo Pix.
 */
function sanitizePixText(text, maxLen = 25) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-]/g, '')
    .trim()
    .slice(0, maxLen)
    .toUpperCase();
}

/**
 * Formata um campo TLV (Tag-Length-Value) no padrão EMVCo.
 */
function emvField(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, '0');
  return `${id}${len}${str}`;
}

/**
 * Calcula CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF) exigido pelo Banco Central para Pix.
 */
function crc16CCITT(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Gera código Pix Copia e Cola (BR Code EMVCo) válido com txid único e valor exato.
 */
function generatePixBrCode({
  chavePix,
  nomeRecebedor,
  cidade,
  valor,
  txid,
  descricao = 'Bolao Robertinho 2027'
}) {
  const cleanKey = String(chavePix || '').trim();
  const cleanName = sanitizePixText(nomeRecebedor || 'ROBERTO BOLAO', 25);
  const cleanCity = sanitizePixText(cidade || 'SAO PAULO', 15);
  const cleanTxid = String(txid || 'BOLAO2027')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 25) || 'BOLAO2027';
  const cleanDesc = sanitizePixText(descricao, 35);

  const gui = emvField('00', 'br.gov.bcb.pix');
  const key = emvField('01', cleanKey);
  const info = cleanDesc ? emvField('02', cleanDesc) : '';
  const merchantAccountInfo = emvField('26', `${gui}${key}${info}`);

  const payloadFormat = emvField('00', '01');
  const merchantCategory = emvField('52', '0000');
  const transactionCurrency = emvField('53', '986'); // BRL
  const transactionAmount = emvField('54', Number(valor).toFixed(2));
  const countryCode = emvField('58', 'BR');
  const merchantName = emvField('59', cleanName);
  const merchantCity = emvField('60', cleanCity);
  const additionalData = emvField('62', emvField('05', cleanTxid));

  const partial =
    payloadFormat +
    merchantAccountInfo +
    merchantCategory +
    transactionCurrency +
    transactionAmount +
    countryCode +
    merchantName +
    merchantCity +
    additionalData +
    '6304';

  const crc = crc16CCITT(partial);
  return `${partial}${crc}`;
}

/**
 * Gera QR Code em Data URL (PNG base64) a partir do BR Code Pix.
 */
async function generatePixQrDataUrl(brCode) {
  return QRCode.toDataURL(brCode, {
    width: 320,
    margin: 2,
    color: {
      dark: '#16141F',
      light: '#FFFFFF'
    }
  });
}

/**
 * Gera um txid único alfanumérico (até 25 chars) para rastreamento automático do Pix.
 */
function generateTxid(grupoNum, cotaNum) {
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  const g = String(grupoNum).padStart(2, '0');
  const c = String(cotaNum).padStart(3, '0');
  const ts = Date.now().toString(36).toUpperCase().slice(-5);
  return `B27G${g}C${c}${ts}${rand}`.slice(0, 25);
}

module.exports = {
  generatePixBrCode,
  generatePixQrDataUrl,
  generateTxid,
  crc16CCITT
};
