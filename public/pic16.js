// pic16.js — Lõi mô phỏng PIC16F877A (assembler + CPU + ngoại vi).
// Không phụ thuộc DOM: chạy được trong trình duyệt (ES module) và trong Node
// để test tự động. UI nằm ở app.js.
// Viết mới hoàn toàn, theo datasheet PIC16F877A (35 lệnh 14-bit, 8K program,
// RAM 368 byte, 4 bank, stack 8 mức, TMR0, ADC 10-bit, USART, LCD HD44780).

// ---------------------------------------------------------------------------
// Bảng thanh ghi: tên -> địa chỉ 7-bit trong bank (địa chỉ đầy đủ = bank*0x80 + a)
// ---------------------------------------------------------------------------
export const REGISTERS = {
  INDF: 0x00, TMR0: 0x01, PCL: 0x02, STATUS: 0x03, FSR: 0x04,
  PORTA: 0x05, PORTB: 0x06, PORTC: 0x07, PORTD: 0x08, PORTE: 0x09,
  PCLATH: 0x0a, INTCON: 0x0b, PIR1: 0x0c, PIR2: 0x0d,
  TMR1L: 0x0e, TMR1H: 0x0f, T1CON: 0x10, TMR2: 0x11, T2CON: 0x12,
  SSPBUF: 0x13, SSPCON: 0x14, CCPR1L: 0x15, CCPR1H: 0x16, CCP1CON: 0x17,
  RCSTA: 0x18, TXREG: 0x19, RCREG: 0x1a, CCPR2L: 0x1b, CCPR2H: 0x1c,
  CCP2CON: 0x1d, ADRESH: 0x1e, ADCON0: 0x1f,
  OPTION_REG: 0x81, OPTION: 0x81, TRISA: 0x85, TRISB: 0x86, TRISC: 0x87, TRISD: 0x88,
  TRISE: 0x89, PIE1: 0x8c, PIE2: 0x8d, PCON: 0x8e, SSPCON2: 0x91, PR2: 0x92,
  SSPADD: 0x93, SSPSTAT: 0x94, TXSTA: 0x98, SPBRG: 0x99,
  CMCON: 0x9c, CVRCON: 0x9d, ADRESL: 0x9e, ADCON1: 0x9f,
  EEDATA: 0x10c, EEADR: 0x10d, EEDATH: 0x10e, EEADRH: 0x10f,
  EECON1: 0x18c, EECON2: 0x18d,
};

// Tên bit thường dùng trong toán hạng bit (BSF STATUS,RP0 / BTFSS INTCON,TMR0IF ...)
const BIT_NAMES = {
  C: 0, DC: 1, Z: 2, PD: 3, TO: 4, RP0: 5, RP1: 6, IRP: 7, nPD: 3, nTO: 4, CARRY: 0, ZERO: 2,
  RBIF: 0, INTF: 1, TMR0IF: 2, RBIE: 3, INTE: 4, TMR0IE: 5, PEIE: 6, GIE: 7, T0IF: 2, T0IE: 5,
  ADON: 0, GO: 2, GO_DONE: 2, GO_nDONE: 2, DONE: 2, NOT_DONE: 2, nDONE: 2, CHS0: 3, CHS1: 4, CHS2: 5, ADCS0: 6, ADCS1: 7,
  ADIF: 6, RCIF: 5, TXIF: 4, TMR1IF: 0, TMR2IF: 1, CCP1IF: 2, SSPIF: 3, PSPIF: 7,
  TX9: 6, TXEN: 5, SYNC: 4, BRGH: 2, TRMT: 1, TX9D: 0, CSRC: 7, TXD8: 0, nTX8: 6, TX8_9: 6,
  SPEN: 7, RX9: 6, SREN: 5, CREN: 4, ADDEN: 3, FERR: 2, OERR: 1, RX9D: 0, RCD8: 0, RC9: 6, nRC8: 6, RC8_9: 6,
  PS0: 0, PS1: 1, PS2: 2, PSA: 3, T0SE: 4, T0CS: 5, INTEDG: 6, RBPU: 7, nRBPU: 7,
  ADFM: 7, PCFG0: 0, PCFG1: 1, PCFG2: 2, PCFG3: 3, ADCS2: 6,
  PSPMODE: 4, IBOV: 5, OBF: 6, IBF: 7,
  NOT_BOR: 0, NOT_POR: 1, nBOR: 0, nPOR: 1, nBO: 0,
  CCP2IF: 0, BCLIF: 3, EEIF: 4, CMIF: 6,
  CM0: 0, CM1: 1, CM2: 2, CIS: 3, C1INV: 4, C2INV: 5, C1OUT: 6, C2OUT: 7,
  CVR0: 0, CVR1: 1, CVR2: 2, CVR3: 3, CVRSS: 4, CVRR: 5, CVROE: 6, CVREN: 7,
  RD: 0, WR: 1, WREN: 2, WRERR: 3, EEPGD: 7,
  SEN: 0, RSEN: 1, PEN: 2, RCEN: 3, ACKEN: 4, ACKDT: 5, ACKSTAT: 6, GCEN: 7,
  TMR1ON: 0, TMR1CS: 1, T1SYNC: 2, NOT_T1SYNC: 2, nT1SYNC: 2, T1INSYNC: 2, T1OSCEN: 3, T1CKPS0: 4, T1CKPS1: 5,
  T2CKPS0: 0, T2CKPS1: 1, TMR2ON: 2, TOUTPS0: 3, TOUTPS1: 4, TOUTPS2: 5, TOUTPS3: 6,
  CCP1M0: 0, CCP1M1: 1, CCP1M2: 2, CCP1M3: 3, CCP1Y: 4, CCP1X: 5,
  CCP2M0: 0, CCP2M1: 1, CCP2M2: 2, CCP2M3: 3, CCP2Y: 4, CCP2X: 5,
  SSPM0: 0, SSPM1: 1, SSPM2: 2, SSPM3: 3, CKP: 4, SSPEN: 5, SSPOV: 6, WCOL: 7,
  BF: 0, UA: 1, R_NW: 2, D_NA: 5, CKE: 6, SMP: 7, R_nW: 2, D_nA: 5, R: 2, S: 3, P: 4, D: 5, I2C_READ: 2, I2C_START: 3, I2C_STOP: 4, I2C_DATA: 5, nW: 2, nA: 5, nWRITE: 2, nADDRESS: 5, R_W: 2, D_A: 5, READ_WRITE: 2, DATA_ADDRESS: 5,
  TMR1IE: 0, TMR2IE: 1, CCP1IE: 2, SSPIE: 3, TXIE: 4, RCIE: 5, ADIE: 6, PSPIE: 7,
  CCP2IE: 0, BCLIE: 3, EEIE: 4, CMIE: 6,
  RA0: 0, RA1: 1, RA2: 2, RA3: 3, RA4: 4, RA5: 5,
  RB0: 0, RB1: 1, RB2: 2, RB3: 3, RB4: 4, RB5: 5, RB6: 6, RB7: 7,
  RC0: 0, RC1: 1, RC2: 2, RC3: 3, RC4: 4, RC5: 5, RC6: 6, RC7: 7,
  RD0: 0, RD1: 1, RD2: 2, RD3: 3, RD4: 4, RD5: 5, RD6: 6, RD7: 7,
  RE0: 0, RE1: 1, RE2: 2,
  TRISA0: 0, TRISA1: 1, TRISA2: 2, TRISA3: 3, TRISA4: 4, TRISA5: 5,
  TRISB0: 0, TRISB1: 1, TRISB2: 2, TRISB3: 3, TRISB4: 4, TRISB5: 5, TRISB6: 6, TRISB7: 7,
  TRISC0: 0, TRISC1: 1, TRISC2: 2, TRISC3: 3, TRISC4: 4, TRISC5: 5, TRISC6: 6, TRISC7: 7,
  TRISD0: 0, TRISD1: 1, TRISD2: 2, TRISD3: 3, TRISD4: 4, TRISD5: 5, TRISD6: 6, TRISD7: 7,
  TRISE0: 0, TRISE1: 1, TRISE2: 2,
};

// Trường nhiều bit trong các struct Xbits của XC8 (pic16f877a.h): tên ->
// {thanh ghi, bit bắt đầu, độ rộng}. Vị trí/độ rộng đối chiếu với tên bit
// đơn trong BIT_NAMES (vd PS0-2 -> PS bắt đầu 0 rộng 3; TOUTPS0-3 ở
// bit 3-6 -> TOUTPS bắt đầu 3 rộng 4). Dùng cho gán/đọc dạng
// OPTION_REGbits.PS = 5 (codegen sinh read-modify-write, giá trị cắt
// theo độ rộng như XC8 thật). Không dùng cho assembler (hợp ngữ chỉ có
// BSF/BCF/BTFSS theo từng bit đơn).
export const FIELD_NAMES = {
  PS:     { reg: 'OPTION_REG', start: 0, width: 3 },
  CHS:    { reg: 'ADCON0', start: 3, width: 3 },
  ADCS:   { reg: 'ADCON0', start: 6, width: 2 },
  PCFG:   { reg: 'ADCON1', start: 0, width: 4 },
  CCP1M:  { reg: 'CCP1CON', start: 0, width: 4 },
  CCP2M:  { reg: 'CCP2CON', start: 0, width: 4 },
  CM:     { reg: 'CMCON', start: 0, width: 3 },
  CVR:    { reg: 'CVRCON', start: 0, width: 4 },
  SSPM:   { reg: 'SSPCON', start: 0, width: 4 },
  T1CKPS: { reg: 'T1CON', start: 4, width: 2 },
  T2CKPS: { reg: 'T2CON', start: 0, width: 2 },
  TOUTPS: { reg: 'T2CON', start: 3, width: 4 },
  RP:     { reg: 'STATUS', start: 5, width: 2 },
  PCLATH: { reg: 'PCLATH', start: 0, width: 5 },
};

// Bit STATUS
const ST_C = 0, ST_DC = 1, ST_Z = 2, ST_PD = 3, ST_TO = 4, ST_RP0 = 5, ST_RP1 = 6, ST_IRP = 7;

// Bản đồ SFR theo bank (địa chỉ 7-bit -> tên), dùng để phân biệt PORTx/TRISx/OPTION...
const SFR_MAP = [
  // bank 0
  { 0x00: 'INDF', 0x01: 'TMR0', 0x02: 'PCL', 0x03: 'STATUS', 0x04: 'FSR',
    0x05: 'PORTA', 0x06: 'PORTB', 0x07: 'PORTC', 0x08: 'PORTD', 0x09: 'PORTE',
    0x0a: 'PCLATH', 0x0b: 'INTCON', 0x0c: 'PIR1', 0x0d: 'PIR2',
    0x0e: 'TMR1L', 0x0f: 'TMR1H', 0x10: 'T1CON', 0x11: 'TMR2', 0x12: 'T2CON',
    0x13: 'SSPBUF', 0x14: 'SSPCON', 0x15: 'CCPR1L', 0x16: 'CCPR1H',
    0x17: 'CCP1CON', 0x18: 'RCSTA', 0x19: 'TXREG', 0x1a: 'RCREG',
    0x1b: 'CCPR2L', 0x1c: 'CCPR2H', 0x1d: 'CCP2CON', 0x1e: 'ADRESH', 0x1f: 'ADCON0' },
  // bank 1
  { 0x00: 'INDF', 0x01: 'OPTION_REG', 0x02: 'PCL', 0x03: 'STATUS', 0x04: 'FSR',
    0x05: 'TRISA', 0x06: 'TRISB', 0x07: 'TRISC', 0x08: 'TRISD', 0x09: 'TRISE',
    0x0a: 'PCLATH', 0x0b: 'INTCON', 0x0c: 'PIE1', 0x0d: 'PIE2', 0x0e: 'PCON',
    0x11: 'SSPCON2', 0x12: 'PR2', 0x13: 'SSPADD', 0x14: 'SSPSTAT', 0x18: 'TXSTA', 0x19: 'SPBRG',
    0x1c: 'CMCON', 0x1d: 'CVRCON', 0x1e: 'ADRESL', 0x1f: 'ADCON1' },
  // bank 2
  { 0x00: 'INDF', 0x01: 'TMR0', 0x02: 'PCL', 0x03: 'STATUS', 0x04: 'FSR',
    0x06: 'PORTB', 0x0a: 'PCLATH', 0x0b: 'INTCON',
    0x0c: 'EEDATA', 0x0d: 'EEADR', 0x0e: 'EEDATH', 0x0f: 'EEADRH' },
  // bank 3
  { 0x00: 'INDF', 0x01: 'OPTION_REG', 0x02: 'PCL', 0x03: 'STATUS', 0x04: 'FSR',
    0x06: 'TRISB', 0x0a: 'PCLATH', 0x0b: 'INTCON',
    0x0c: 'EECON1', 0x0d: 'EECON2' },
];

const PORT_BITS = [6, 8, 8, 8, 3]; // số chân thật của PORTA..PORTE
const PORT_NAMES = ['PORTA', 'PORTB', 'PORTC', 'PORTD', 'PORTE'];
const PORT_PREFIX = ['RA', 'RB', 'RC', 'RD', 'RE'];

// 'RB1' -> { id, port: 1, bit: 1 }; null nếu không phải chân I/O
// (MCLR/VDD/VSS/OSC, RA6/RA7/RE3.. không tồn tại trên DIP-40).
export function parsePicPinId(id) {
  const m = typeof id === 'string' ? id.match(/^(RA|RB|RC|RD|RE)([0-7])$/) : null;
  if (!m) return null;
  const port = PORT_PREFIX.indexOf(m[1]);
  const bit = Number(m[2]);
  if (port < 0 || bit >= PORT_BITS[port]) return null;
  return { id, port, bit };
}
const picIdOf = (portIdx, bit) => PORT_PREFIX[portIdx] + bit;

// Chân analog AN0..AN7 (datasheet): RA0–RA3, RA5, RE0–RE2.
export const ANALOG_PINS = [
  { id: 'RA0', port: 0, bit: 0, analog: 0 },
  { id: 'RA1', port: 0, bit: 1, analog: 1 },
  { id: 'RA2', port: 0, bit: 2, analog: 2 },
  { id: 'RA3', port: 0, bit: 3, analog: 3 },
  { id: 'RA5', port: 0, bit: 5, analog: 4 },
  { id: 'RE0', port: 4, bit: 0, analog: 5 },
  { id: 'RE1', port: 4, bit: 1, analog: 6 },
  { id: 'RE2', port: 4, bit: 2, analog: 7 },
];

// ---------------------------------------------------------------------------
// Tiện ích số
// ---------------------------------------------------------------------------
// Tìm vị trí toán tử + / - ở cấp ngoài cùng (bỏ qua ký tự trong '...' và dấu âm ở đầu).
function findAddSubOp(t) {
  let q = null;
  for (let i = 1; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"') q = ch;
    else if (ch === '+' || ch === '-') return i;
  }
  return -1;
}

// radix: cơ số mặc định cho số không có tiền tố (10 mặc định; directive RADIX đổi được)
// curAddr: địa chỉ lệnh hiện tại — ký hiệu $ trong MPLAB (vd GOTO $-1 = lặp tại chỗ)
function parseNumberToken(tok, symbols, radix = 10, curAddr = null) {
  const t = String(tok).trim();
  if (t === '') return null;
  // HIGH/LOW: HIGH label = byte cao, LOW label = byte thấp (bảng tra, PCLATH)
  const hl = t.match(/^(HIGH|LOW)\s+(.+)$/i);
  if (hl) {
    const v = parseNumberToken(hl[2], symbols, radix, curAddr);
    if (v === null) return null;
    return hl[1].toUpperCase() === 'HIGH' ? (v >> 8) & 0xff : v & 0xff;
  }
  // Biểu thức cộng/trừ đơn giản: A+B, A-B, label+1 (đệ quy, chỉ + và -)
  const opIdx = findAddSubOp(t);
  if (opIdx > 0) {
    const a = parseNumberToken(t.slice(0, opIdx), symbols, radix, curAddr);
    const b = parseNumberToken(t.slice(opIdx + 1), symbols, radix, curAddr);
    if (a === null || b === null) return null;
    return t[opIdx] === '+' ? a + b : a - b;
  }
  if (t === '$') return curAddr; // địa chỉ hiện tại (GOTO $ = lặp tại chỗ)
  if (/^'.'$/.test(t) || /^"."$/.test(t)) return t.charCodeAt(1); // 'A'
  if (/^0x[0-9a-fA-F]+$/i.test(t)) return parseInt(t, 16);
  if (/^\$[0-9a-fA-F]+$/i.test(t)) return parseInt(t.slice(1), 16);
  if (/^0b[01]+$/i.test(t)) return parseInt(t.slice(2), 2);
  if (/^H'[0-9a-fA-F]+'$/.test(t.toUpperCase())) return parseInt(t.slice(2, -1), 16);
  if (/^B'[01]+'$/.test(t.toUpperCase())) return parseInt(t.slice(2, -1), 2);
  if (/^D'[0-9]+'$/.test(t.toUpperCase())) return parseInt(t.slice(2, -1), 10);
  if (/^O'[0-7]+'$/.test(t.toUpperCase())) return parseInt(t.slice(2, -1), 8);
  if (/^\.[0-9]+$/.test(t)) return parseInt(t.slice(1), 10); // .100 kiểu MPLAB
  if (/^-?[0-9]+$/.test(t)) return parseInt(t, radix); // số trần theo RADIX (mặc định thập phân)
  const up = t.toUpperCase();
  if (up in REGISTERS) return REGISTERS[up];
  if (symbols && up in symbols) return symbols[up];
  return null;
}

// Tách comment ';' nhưng giữ nguyên ký tự trong ngoặc '...' / "..."
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ';') return line.slice(0, i);
  }
  return line;
}

// ---------------------------------------------------------------------------
// LCD HD44780 (16x2): state machine theo lệnh, dữ liệu qua PORTD, RS=RE0, E=RE1
// ---------------------------------------------------------------------------
export class LCD {
  constructor() { this.reset(); }
  reset() {
    this.ddram = new Uint8Array(128).fill(0x20);
    // CGRAM 64 byte: 8 ký tự tự tạo × 8 hàng, mỗi hàng chỉ 5 bit có nghĩa
    // (bit 4 = cột trái nhất). Mất khi mất nguồn, giống HD44780 thật.
    this.cgram = new Uint8Array(64);
    this.addr = 0; this.addrIsCgram = false;
    this.displayOn = true; this.cursorOn = false; this.blink = false;
    this.entryInc = true;
    // Offset cửa sổ hiển thị (0..39), CHUNG cho cả 2 dòng: lệnh shift
    // màn hình (0x18/0x1C) trượt cửa sổ này trong DDRAM, không sửa DDRAM.
    this.shift = 0;
  }
  command(cmd) {
    if (cmd === 0x01) { this.ddram.fill(0x20); this.addr = 0; this.addrIsCgram = false; this.shift = 0; } // Clear display: chỉ DDRAM, CGRAM giữ nguyên; màn hình về vị trí gốc
    else if (cmd === 0x02) { this.addr = 0; this.addrIsCgram = false; this.shift = 0; } // Return home: con trỏ về 0, màn hình về vị trí gốc
    else if ((cmd & 0xfc) === 0x04) { this.entryInc = !!(cmd & 0x02); } // Entry mode
    else if ((cmd & 0xf8) === 0x08) { // Display on/off
      this.displayOn = !!(cmd & 0x04); this.cursorOn = !!(cmd & 0x02); this.blink = !!(cmd & 0x01);
    } else if ((cmd & 0xf0) === 0x10) { // Cursor/display shift (0x10-0x1F): bit 3 = S/C, bit 2 = R/L
      const toDisplay = !!(cmd & 0x08); // S/C: 1 = dịch màn hình, 0 = dịch con trỏ
      const toRight = !!(cmd & 0x04); // R/L: 1 = phải, 0 = trái
      if (toDisplay) {
        // Dịch màn hình: dịch trái (0x18) thì cửa sổ trượt sang phải trong
        // DDRAM (ký tự trái trôi ra, ký tự phải hiện vào); dịch phải (0x1C)
        // thì ngược lại. Không đổi DDRAM, không đổi con trỏ.
        this.shift = (this.shift + (toRight ? 39 : 1)) % 40;
      } else {
        // Dịch con trỏ (0x14 phải / 0x10 trái): quay vòng như writeData,
        // không đổi DDRAM, không đổi shift.
        if (toRight) {
          this.addr++;
          if (this.addr === 0x28) this.addr = 0x40;
          else if (this.addr === 0x68) this.addr = 0x00;
        } else {
          this.addr--;
          if (this.addr === 0x3f) this.addr = 0x27;
          else if (this.addr < 0) this.addr = 0x67;
        }
      }
    } else if (cmd & 0x80) { this.addr = cmd & 0x7f; this.addrIsCgram = false; } // Set DDRAM address
    else if (cmd & 0x40) { this.addr = cmd & 0x3f; this.addrIsCgram = true; } // Set CGRAM address (0x40-0x7F)
    // 0x20-0x3F function set: không cần cho bài lab
  }
  writeData(ch) {
    if (this.addrIsCgram) {
      this.cgram[this.addr & 0x3f] = ch & 0x1f; // mỗi hàng CGRAM chỉ 5 bit
      if (this.entryInc) this.addr = (this.addr + 1) & 0x3f; // tự tăng, quay vòng trong 64 byte
      else this.addr = (this.addr - 1) & 0x3f;
      return;
    }
    this.ddram[this.addr & 0x7f] = ch & 0xff;
    if (this.entryInc) {
      this.addr++;
      if (this.addr === 0x28) this.addr = 0x40; // hết dòng 1 -> sang dòng 2
      else if (this.addr === 0x68) this.addr = 0x00;
    } else {
      this.addr--;
      if (this.addr === 0x3f) this.addr = 0x27;
      else if (this.addr < 0) this.addr = 0x67;
    }
  }
  // Pattern 8 hàng (mỗi hàng 5 bit) của ký tự tự tạo mã code (0-7). Trả về mảng mới.
  getCustomChar(code) {
    const base = (code & 0x07) * 8;
    return Array.from(this.cgram.slice(base, base + 8));
  }
  // Mỗi ô màn hình: { ch, custom } — custom là mảng 8 hàng (5 bit) khi mã
  // DDRAM < 0x10 (HD44780: mã 0-7 và 8-15 đều trỏ tới cùng ký tự CGRAM 0-7),
  // ngược lại null. getLines() giữ nguyên (mã 0-7 vẫn là ' ') để test cũ không đổi.
  getDisplayCells() {
    const cell = (b) => {
      const ch = (b >= 32 && b < 127) ? String.fromCharCode(b) : ' ';
      return { ch, custom: b < 0x10 ? this.getCustomChar(b) : null };
    };
    const line = (base) => { const out = []; for (let i = 0; i < 16; i++) out.push(cell(this.ddram[base + (this.shift + i) % 40])); return out; };
    return [line(0), line(0x40)];
  }
  getLines() {
    const dec = (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' ');
    let l0 = '', l1 = '';
    for (let i = 0; i < 16; i++) l0 += dec(this.ddram[(this.shift + i) % 40]);
    for (let i = 0; i < 16; i++) l1 += dec(this.ddram[0x40 + (this.shift + i) % 40]);
    return [l0, l1];
  }
  getText() { const [a, b] = this.getLines(); return a + '\n' + b; }
}

// ---------------------------------------------------------------------------
// ASSEMBLER 2-pass cho 35 lệnh PIC16F877A
// Pass 1: gom nhãn + EQU, tính địa chỉ từng dòng (BANKSEL = 2 lệnh).
// Pass 2: mã hoá. Trả về { program, errors, lineToAddr, addrToLine, listing, labels }
// ---------------------------------------------------------------------------
const MNEMONICS = new Set(['NOP', 'RETURN', 'RETFIE', 'RETLW', 'CALL', 'GOTO',
  'MOVLW', 'MOVWF', 'MOVF', 'CLRF', 'CLRW', 'ADDWF', 'ADDLW', 'SUBWF', 'SUBLW',
  'ANDWF', 'ANDLW', 'IORWF', 'IORLW', 'XORWF', 'XORLW', 'INCF', 'DECFSZ',
  'INCFSZ', 'DECF', 'COMF', 'RLF', 'RRF', 'SWAPF', 'BSF', 'BCF', 'BTFSS',
  'BTFSC', 'SLEEP', 'CLRWDT']);
// Mọi từ khoá đứng đầu dòng mà assembler tự xử lý (lệnh + chỉ thị): một
// dòng bắt đầu bằng các từ này là lệnh/chỉ thị trọn vẹn, KHÔNG phải dạng
// "nhãn + lệnh" (xem khối tách nhãn bên dưới). Dùng để tránh nhầm toán hạng
// trùng tên chỉ thị thành nhãn, vd "BANKSEL res" bị tách thành nhãn
// BANKSEL + chỉ thị RES (biến toàn cục tên res, data, db... đều dính).
const DIRECTIVES = new Set([...MNEMONICS, 'DB', 'DW', 'DATA', 'DT', 'DA', 'RES',
  'FILL', 'BANKSEL', 'PAGESEL', 'EQU', 'VARIABLE', 'CONSTANT', 'ORG', 'END',
  '__CONFIG', 'CONFIG', 'LIST', '#INCLUDE', 'INCLUDE', 'PROCESSOR', 'ERRORLEVEL',
  'TITLE', 'PAGE', 'SUBTITLE', 'MESSG', 'EXPAND', 'NOEXPAND', 'NOLIST', 'SET',
  'RADIX', 'MACRO', 'IF', 'WHILE', '#IFDEF', '#IFNDEF', 'ENDM', 'ENDIF', 'ENDW',
  '#ENDIF', 'ELSE', '#ELSE', 'DE', 'ERROR', 'CBLOCK', 'ENDC']);

function splitOperands(s) {
  // Tách theo dấu phẩy, giữ nguyên 'x' trong ngoặc đơn
  const out = []; let cur = '', q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === ',') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '' || out.length) out.push(cur.trim());
  return out.filter((x) => x !== '');
}

function bankOfAddress(addr) { return (addr >> 7) & 3; }

function encodeInstruction(mn, ops, symbols, lineNo, radix = 10, curAddr = null) {
  const err = (m) => ({ error: m });
  const num = (tok) => {
    const v = parseNumberToken(tok, symbols, radix, curAddr);
    return v === null ? undefined : v;
  };
  // Lệnh không toán hạng
  if (mn === 'NOP') return { code: 0x0000, size: 1 };
  if (mn === 'RETURN') return { code: 0x0008, size: 1 };
  if (mn === 'RETFIE') return { code: 0x0009, size: 1 };
  if (mn === 'CLRW') return { code: 0x0100, size: 1 };
  if (mn === 'SLEEP') return { code: 0x0063, size: 1 };
  if (mn === 'CLRWDT') return { code: 0x0064, size: 1 };
  // Lệnh literal 8-bit: MOVLW/RETLW/ADDLW/SUBLW/ANDLW/IORLW/XORLW
  const litBase = { MOVLW: 0x3000, RETLW: 0x3400, ADDLW: 0x3e00, SUBLW: 0x3c00, ANDLW: 0x3900, IORLW: 0x3800, XORLW: 0x3a00 };
  if (mn in litBase) {
    if (ops.length !== 1) return err(`${mn} cần 1 toán hạng`);
    const k = num(ops[0]);
    if (k === undefined) return err(`Không hiểu hằng "${ops[0]}"`);
    return { code: litBase[mn] | (k & 0xff), size: 1 };
  }
  // CALL / GOTO: địa chỉ 11-bit
  if (mn === 'CALL' || mn === 'GOTO') {
    if (ops.length !== 1) return err(`${mn} cần 1 nhãn/địa chỉ`);
    const k = num(ops[0]);
    if (k === undefined) return err(`Không hiểu nhãn "${ops[0]}"`);
    return { code: (mn === 'CALL' ? 0x2000 : 0x2800) | (k & 0x7ff), size: 1 };
  }
  // MOVWF / CLRF: 1 toán hạng file
  if (mn === 'MOVWF' || mn === 'CLRF') {
    if (ops.length !== 1) return err(`${mn} cần 1 thanh ghi`);
    const f = num(ops[0]);
    if (f === undefined) return err(`Không hiểu thanh ghi "${ops[0]}"`);
    return { code: (mn === 'MOVWF' ? 0x0080 : 0x0180) | (f & 0x7f), size: 1 };
  }
  // Lệnh byte: f[,d] — d mặc định F (1), trừ MOVF cũng mặc định F
  const byteBase = { ADDWF: 0x0700, ANDWF: 0x0500, CLRWDT2: 0, COMF: 0x0900, DECF: 0x0300, DECFSZ: 0x0b00, INCF: 0x0a00, INCFSZ: 0x0f00, IORWF: 0x0400, MOVF: 0x0800, RLF: 0x0d00, RRF: 0x0c00, SUBWF: 0x0200, SWAPF: 0x0e00, XORWF: 0x0600 };
  if (mn in byteBase) {
    if (ops.length < 1 || ops.length > 2) return err(`${mn} cần dạng: ${mn} f [,W|F]`);
    const f = num(ops[0]);
    if (f === undefined) return err(`Không hiểu thanh ghi "${ops[0]}"`);
    let d = 1;
    if (ops.length === 2) {
      const t = ops[1].toUpperCase();
      if (t === 'W' || t === '0') d = 0;
      else if (t === 'F' || t === '1') d = 1;
      else return err(`Đích phải là W hoặc F, nhận "${ops[1]}"`);
    }
    return { code: byteBase[mn] | (d << 7) | (f & 0x7f), size: 1 };
  }
  // Lệnh bit: f,b
  const bitBase = { BCF: 0x1000, BSF: 0x1400, BTFSC: 0x1800, BTFSS: 0x1c00 };
  if (mn in bitBase) {
    if (ops.length !== 2) return err(`${mn} cần dạng: ${mn} f, bit`);
    const f = num(ops[0]);
    if (f === undefined) return err(`Không hiểu thanh ghi "${ops[0]}"`);
    // Tên bit (C/Z/...) luôn ưu tiên trước tên biến: một biến toàn cục
    // tên `c` không được 'ăn' mất cờ Carry trong `BTFSC STATUS, C`
    // (trước đây num('C') trả về địa chỉ của biến c -> lỗi 'Số bit
    // phải 0..7' khó hiểu mỗi khi code dùng nhân/chia/dịch).
    const bn = ops[1].toUpperCase();
    let b = bn in BIT_NAMES ? BIT_NAMES[bn] : num(ops[1]);
    if (b === undefined) return err(`Không hiểu bit "${ops[1]}"`);
    if (b < 0 || b > 7) return err(`Số bit phải 0..7, nhận ${b}`);
    return { code: bitBase[mn] | (b << 7) | (f & 0x7f), size: 1 };
  }
  return err(`Lệnh không hỗ trợ: ${mn}`);
}

// Thay thế #define theo từng từ (toàn từ, không chạm chuỗi '...' / "...").
// Lặp tối đa 5 lần để #define lồng nhau (A -> B -> 0x20) cũng thay được.
// ---------------------------------------------------------------------------
// PAGESEL TỰ ĐỘNG (sửa lỗi chương trình > 2048 từ lệnh nhảy sai trang).
//
// Vấn đề: CALL/GOTO chỉ mang 11 bit đích (0x000-0x7FF); 2 bit cao của
// đích lấy từ PCLATH<4:3>. Codegen (và code asm tay) không đặt PCLATH nên
// mọi CALL/GOTO qua ranh giới trang 2048 từ đều nhảy về trang 0 — chương
// trình lớn (vd mạng neural 5 neuron, ~2600 từ) chạy tới lệnh CALL đầu
// tiên sang trang 1 thì lạc, LCD kẹt ở "AI OK" (tái hiện 09/12, xem
// test (bq-*)). Assembler tự chèn PAGESEL để giữ bất biến sau:
//   "tại mỗi lệnh CALL/GOTO, PCLATH<4:3> == trang của đích nhảy".
// Cách giữ: (1) trước mỗi CALL/GOTO mà PCLATH hiện tại không đúng trang
// đích thì chèn PAGESEL (2 lệnh BSF/BCF PCLATH,3/4); (2) sau CALL và sau
// GOTO thì PCLATH coi như KHÔNG BIẾT (đường trở về từ hàm có thể để
// PCLATH ở trang khác; code sau GOTO chỉ tới được bằng nhảy từ nơi khác);
// (3) tại mỗi nhãn/địa chỉ là đích nhảy thì PCLATH cũng coi như không
// biết (nhảy tới đặt PCLATH theo trang đích, còn rơi tiếp thì giữ trạng
// thái tuyến tính — không biết đường nào tới nên phải chèn lại cho chắc).
// PAGESEL KHÔNG được đứng ngay sau lệnh skip (BTFSC/BTFSS/DECFSZ/
// INCFSZ): skip chỉ bỏ qua ĐÚNG 1 từ lệnh, sẽ bỏ qua nửa đầu PAGESEL và
// làm lệch PCLATH. Vì vậy khi lệnh nhảy đứng ngay sau 1 skip thì PAGESEL
// được chèn TRƯỚC skip đó (skip vẫn bỏ qua đúng lệnh nhảy, PAGESEL đã
// chạy xong trước đó). Chèn PAGESEL làm dịch địa chỉ nên lặp tới khi ổn
// định (điểm cố định): mỗi vòng tính lại địa chỉ nhãn rồi quét lại.
// Chương trình chỉ dùng PCLATH=0 khi reset nên trạng thái đầu là trang 0.
// Giới hạn: chương trình sau khi chèn vẫn phải <= 8192 từ lệnh.
// ---------------------------------------------------------------------------
const SKIP_MNEMONICS = new Set(['BTFSC', 'BTFSS', 'DECFSZ', 'INCFSZ']);

function pageOfAddr(addr) { return (addr >> 11) & 3; }

function resolveJumpTarget(info, symbols) {
  if (!info.ops || !info.ops.length) return null;
  const v = parseNumberToken(info.ops[0], symbols, info.radix || 10, info.addr);
  return (v === null || v === undefined) ? null : v & 0x1fff;
}

// Lệnh có ghi vào PCL không? (MOVWF/CLRF PCL, lệnh byte/bit với f=PCL
// và đích F — ghi PCL là nhảy có tính toán, PCLATH sau đó không biết.)
function writesPCL(info, symbols) {
  const mn = info.mnemonic;
  if (!mn || !info.ops || !info.ops.length) return false;
  const f = parseNumberToken(info.ops[0], symbols, info.radix || 10, info.addr);
  if (f !== 0x02) return false;
  if (mn === 'MOVWF' || mn === 'CLRF' || mn === 'BSF' || mn === 'BCF') return true;
  const byteOps = new Set(['ADDWF', 'SUBWF', 'INCF', 'DECF', 'COMF', 'RLF', 'RRF', 'SWAPF', 'XORWF', 'ANDWF', 'IORWF', 'MOVF', 'DECFSZ', 'INCFSZ']);
  if (!byteOps.has(mn)) return false;
  if (info.ops.length < 2) return true; // đích mặc định F
  const d = String(info.ops[1]).toUpperCase();
  return d === 'F' || d === '1';
}

// Tính lại địa chỉ mọi dòng (ORG giữ nguyên giá trị đích). Trả về tổng
// số từ lệnh đã dùng (địa chỉ cuối).
function relayout(lineInfo, labels, symbols) {
  let pc = 0, maxPc = 0;
  for (const info of lineInfo) {
    if (info.directive === 'END') break;
    if (info.directive === 'ORG') pc = info.addr;
    info.addr = pc;
    if (info.label) { const up = info.label.toUpperCase(); labels[up] = pc; symbols[up] = pc; }
    if (Array.isArray(info.labels)) for (const lb of info.labels) { const up = lb.toUpperCase(); labels[up] = pc; symbols[up] = pc; }
    pc += info.size || 0;
    if (pc > maxPc) maxPc = pc;
  }
  return maxPc;
}

// Chèn PAGESEL tự động vào lineInfo (điểm cố định). Cập nhật labels/
// symbols theo địa chỉ mới. Đẩy lỗi vào errors nếu chương trình quá lớn
// hoặc không ổn định.
//
// Quy tắc (bất biến: tại mỗi lệnh CALL/GOTO, PCLATH<4:3> phải bằng trang
// của đích nhảy):
//  - state = trang PCLATH theo đường rơi tiếp (tuyến tính), -1 = không biết.
//    fallsThrough = lệnh trước có rơi tiếp tới lệnh này không.
//  - Sau CALL: state = -1 (đường trở về: hàm con có thể để PCLATH ở
//    trang bất kỳ), nhưng vẫn rơi tiếp được.
//  - Sau GOTO/RETURN/RETFIE/RETLW: KHÔNG rơi tiếp — lệnh sau chỉ tới
//    được bằng nhảy (PCLATH = trang của đích nhảy), nên state = trang
//    của địa chỉ ngay sau lệnh. Nhờ đó vòng lặp delay (DECFSZ + GOTO
//    quay lại) không bị chèn PAGESEL thừa: đầu vòng lặp là đích nhảy ở
//    cùng trang, state đã đúng, GOTO quay lại không cần PAGESEL.
//  - Tại 1 địa chỉ là đích nhảy: nếu không rơi tiếp tới được (lệnh trước
//    là GOTO/RETURN) thì state = trang của địa chỉ đó (chỉ có đường nhảy
//    tới, PCLATH đã đặt theo trang đích); nếu rơi tiếp được thì hợp 2
//    khả năng — khác nhau thì state = -1.
//  - PAGESEL chèn TRƯỚC lệnh nhảy, trừ khi lệnh trước nó là skip
//    (BTFSC/BTFSS/DECFSZ/INCFSZ) thì chèn TRƯỚC skip đó (không được chèn
//    giữa skip và lệnh bị skip). Khi chèn, nhãn tại địa chỉ của lệnh
//    nhảy (kể cả nhãn của skip nếu chèn trước skip) được CHUYỂN sang
//    item PAGESEL — nhưng CHỈ nhãn nào sau khi chèn nằm khác trang với
//    đích nhảy; nhãn còn cùng trang thì để lại (nhảy tới nó tự đặt
//    PCLATH đúng trang đích rồi). Nếu chuyển cả nhãn đầu vòng lặp thì
//    PAGESEL nằm trong vòng lặp, chạy mỗi vòng làm delay chậm hẳn.
function autoPageSel(lineInfo, labels, symbols, errors) {
  // Nhãn gắn trên 1 item: label (1 cái) hoặc labels (nhiều cái, do
  // PAGESEL chèn trước đó đã gom về).
  const labelsAt = (idx) => {
    const info = lineInfo[idx];
    const out = [];
    if (info.label) out.push(info.label);
    if (Array.isArray(info.labels)) out.push(...info.labels);
    return out;
  };
  for (let iter = 0; iter < 32; iter++) {
    const used = relayout(lineInfo, labels, symbols);
    if (used > 8192) {
      errors.push({ line: 1, message: `Chương trình quá lớn: ${used} từ lệnh, tối đa 8192 từ (bộ nhớ chương trình PIC16F877A)` });
      return;
    }
    // Tập địa chỉ là đích của 1 lệnh nhảy (CALL/GOTO).
    const jumpTargets = new Set();
    for (const info of lineInfo) {
      if (info.directive === 'END') break;
      if (info.mnemonic === 'CALL' || info.mnemonic === 'GOTO') {
        const t = resolveJumpTarget(info, symbols);
        if (t !== null) jumpTargets.add(t);
      }
    }
    let state = 0; // PCLATH lúc reset = 0 (trang 0 đã biết)
    let fallsThrough = true; // lệnh trước có rơi tiếp tới đây không
    let prevEnd = 0; // địa chỉ kết thúc của item trước (để biết ORG có rơi tiếp không)
    const inserts = []; // {at, to, targetOp, lineNo, radix}
    for (let i = 0; i < lineInfo.length; i++) {
      const info = lineInfo[i];
      if (info.directive === 'END') break;
      if (info.directive === 'ORG') {
        if (info.addr !== prevEnd) { state = -1; fallsThrough = false; } // ORG nhảy cóc: không rơi tiếp tới được
        prevEnd = info.addr;
        continue;
      }
      // Địa chỉ này là đích nhảy: hợp đường nhảy tới (PCLATH = trang của
      // địa chỉ) với đường rơi tiếp (state tuyến tính).
      if (jumpTargets.has(info.addr)) {
        if (!fallsThrough) state = pageOfAddr(info.addr);
        else if (state !== -1 && state !== pageOfAddr(info.addr)) state = -1;
      }
      const mn = info.mnemonic;
      const nextAddr = info.addr + (info.size || 0);
      if (mn === 'CALL' || mn === 'GOTO') {
        const target = resolveJumpTarget(info, symbols);
        if (target !== null) {
          const tp = pageOfAddr(target);
          if (state === -1 || state !== tp) {
            // Tìm chỗ chèn: trước lệnh nhảy; lùi qua các nhãn đứng một
            // mình cùng địa chỉ, rồi nếu gặp skip thì chèn trước skip,
            // rồi lùi tiếp qua các nhãn cùng địa chỉ của skip.
            let at = i;
            for (let j = i - 1; j >= 0; j--) {
              const prev = lineInfo[j];
              if (!prev.mnemonic && !prev.directive && prev.addr === info.addr) { at = j; continue; }
              if (prev.mnemonic && SKIP_MNEMONICS.has(prev.mnemonic)) at = j;
              break;
            }
            while (at > 0) {
              const prev = lineInfo[at - 1];
              if (!prev.mnemonic && !prev.directive && prev.addr === lineInfo[at].addr) { at--; continue; }
              break;
            }
            // '$' trong toán hạng phải thành địa chỉ tuyệt đối: nếu giữ
            // nguyên, vòng sau nó phân giải theo địa chỉ của chính
            // PAGESEL (sai khi PAGESEL nằm khác trang với lệnh nhảy).
            const rawOp = info.ops[0];
            const targetOp = /\$/.test(rawOp) ? String(target) : rawOp;
            inserts.push({ at, to: i, targetOp, lineNo: info.lineNo, radix: info.radix || 10, tp });
            state = tp;
          }
        }
        if (mn === 'CALL') { state = -1; fallsThrough = true; } // trở về: PCLATH không biết
        else { state = pageOfAddr(nextAddr); fallsThrough = false; } // GOTO: lệnh sau chỉ tới bằng nhảy
      } else if (mn === 'PAGESEL') {
        const target = info.ops && info.ops.length
          ? parseNumberToken(info.ops[0], symbols, info.radix || 10, info.addr) : null;
        if (target !== null && target !== undefined) state = pageOfAddr(target & 0x1fff);
        else state = -1;
        fallsThrough = true;
      } else {
        // Lệnh thường / nhãn đứng một mình.
        if (mn === 'RETURN' || mn === 'RETFIE' || mn === 'RETLW') {
          state = pageOfAddr(nextAddr); fallsThrough = false; // lệnh sau chỉ tới bằng nhảy
        } else if (mn && writesPCL(info, symbols)) {
          state = -1; fallsThrough = true;
        } else if (mn) {
          fallsThrough = true; // lệnh thường (kể cả skip, RES): rơi tiếp tới lệnh sau
        }
        // Nhãn đứng một mình (mn rỗng): không đổi fallsThrough — lệnh
        // sau nhãn cùng địa chỉ, cùng đường tới.
      }
      prevEnd = nextAddr;
    }
    if (inserts.length === 0) return;
    // Quyết định nhãn nào CHUYỂN sang PAGESEL (xem ghi chú đầu hàm):
    // chỉ chuyển nhãn mà sau mọi lần chèn, địa chỉ cuối của nó ở khác
    // trang với đích nhảy. Nhãn còn cùng trang thì ĐỂ LẠI trên lệnh gốc
    // — nhảy tới nhãn đó tự đặt PCLATH đúng trang đích rồi, không cần
    // qua PAGESEL. Điều này quan trọng với đầu vòng lặp (DECFSZ + GOTO
    // quay lại): nếu chuyển nhãn đầu vòng sang PAGESEL thì PAGESEL nằm
    // trong vòng lặp, chạy mỗi vòng (delay chậm ~60%); để lại thì nó
    // chỉ chạy 1 lần lúc vào vòng.
    // Địa chỉ cuối của nhãn tại item k = A + 2*(số lần chèn có at <= k).
    for (const ins of inserts) {
      const moved = [];
      for (let k = ins.at; k <= ins.to; k++) {
        const shift = 2 * inserts.filter((o) => o.at <= k).length;
        for (const lb of labelsAt(k)) {
          if (pageOfAddr(lineInfo[k].addr + shift) !== ins.tp) moved.push(lb);
        }
      }
      ins.moved = moved;
    }
    // Chèn từ cuối lên đầu để chỉ số trước không lệch; chuyển các nhãn
    // đã chọn sang item PAGESEL, nhãn còn lại giữ nguyên trên lệnh gốc.
    inserts.sort((a, b) => (b.at - a.at) || (b.to - a.to));
    for (const ins of inserts) {
      const movedSet = new Set(ins.moved);
      for (let k = ins.at; k <= ins.to; k++) {
        if (lineInfo[k].label && movedSet.has(lineInfo[k].label)) lineInfo[k].label = null;
        if (Array.isArray(lineInfo[k].labels)) {
          lineInfo[k].labels = lineInfo[k].labels.filter((lb) => !movedSet.has(lb));
        }
      }
      const item = {
        lineNo: ins.lineNo, label: null, mnemonic: 'PAGESEL',
        ops: [ins.targetOp], size: 2, addr: 0, radix: ins.radix,
      };
      if (ins.moved.length) item.labels = ins.moved;
      lineInfo.splice(ins.at, 0, item);
    }
  }
  errors.push({ line: 1, message: 'PAGESEL tự động không ổn định sau 32 vòng lặp (chương trình có cấu trúc nhảy bất thường)' });
}
function applyDefines(line, defines) {
  const names = Object.keys(defines);
  if (!names.length) return line;
  const parts = line.split(/('[^']*'|"[^"]*")/g);
  for (let i = 0; i < parts.length; i += 2) {
    let seg = parts[i];
    for (let iter = 0; iter < 5; iter++) {
      let changed = false;
      for (const name of names) {
        const re = new RegExp(`\\b${name}\\b`, 'gi');
        const next = seg.replace(re, defines[name]);
        if (next !== seg) { seg = next; changed = true; }
      }
      if (!changed) break;
    }
    parts[i] = seg;
  }
  return parts.join('');
}

export function assemble(source) {
  const lines = String(source).split(/\r?\n/);
  const errors = [];
  const labels = {};      // TÊN -> địa chỉ
  const symbols = {};     // EQU + CBLOCK + nhãn (dùng khi parse số)
  const lineInfo = [];    // mỗi dòng: { lineNo, label, mnemonic, ops, addr, size }
  let pc = 0;
  let cblockAddr = null;  // null = ngoài khối CBLOCK; số = địa chỉ tiếp theo để gán
  let radix = 10;         // cơ số mặc định cho số trần (directive RADIX đổi được)
  const defines = {};     // #define NAME -> chuỗi thay thế (theo thứ tự xuất hiện)
  let skipDepth = 0;      // >0 = đang bỏ qua khối chưa hỗ trợ (MACRO / IF / WHILE / #ifdef)
  let skipKind = null;    // 'MACRO' | 'IF' | 'WHILE' | 'IFDEF'

  // --- Pass 1: quét nhãn, EQU, ORG; tính địa chỉ ---
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const clean0 = stripComment(lines[i]).trim();
    if (!clean0) { lineInfo.push({ lineNo }); continue; }
    // Khối chưa hỗ trợ: bỏ qua tới ENDM/ENDIF/ENDW/#ENDIF tương ứng (đếm
    // lồng nhau), chỉ báo 1 lỗi rõ ràng ở dòng mở khối.
    if (skipDepth > 0) {
      const sk = clean0.split(/\s+/)[0].toUpperCase();
      if (sk === 'MACRO' || sk === 'IF' || sk === 'WHILE' || sk === '#IFDEF' || sk === '#IFNDEF') skipDepth++;
      else if (sk === 'ENDM' || sk === 'ENDIF' || sk === 'ENDW' || sk === '#ENDIF') {
        skipDepth--;
        if (skipDepth === 0) skipKind = null;
      }
      lineInfo.push({ lineNo }); continue;
    }
    // #define / #undef: ghi lại rồi bỏ dòng; áp dụng cho các dòng sau.
    {
      const firstTok = clean0.split(/\s+/)[0].toUpperCase();
      if (firstTok === '#DEFINE' || firstTok === 'DEFINE') {
        const mDef = clean0.match(/^#?DEFINE\s+([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/i);
        if (mDef) defines[mDef[1].toUpperCase()] = mDef[2].trim();
        else errors.push({ line: lineNo, message: `#define không hiểu dòng: "${clean0}"` });
        lineInfo.push({ lineNo, directive: 'DEFINE' }); continue;
      }
      if (firstTok === '#UNDEF' || firstTok === 'UNDEF') {
        const mUn = clean0.match(/^#?UNDEF\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/i);
        if (mUn) delete defines[mUn[1].toUpperCase()];
        else errors.push({ line: lineNo, message: `#undef không hiểu dòng: "${clean0}"` });
        lineInfo.push({ lineNo, directive: 'UNDEF' }); continue;
      }
    }
    const clean = applyDefines(clean0, defines);
    // CBLOCK/ENDC và tên biến trong khối: xử lý TRƯỚC khi tách nhãn, vì
    // "X:3" trong CBLOCK là giữ 3 byte, không phải nhãn code "X:".
    {
      const firstTok = clean.split(/\s+/)[0].toUpperCase();
      if (firstTok === 'CBLOCK') {
        const tailC = clean.slice(clean.split(/\s+/)[0].length).trim();
        const v = parseNumberToken(tailC, symbols, radix, pc);
        if (v === null || v === undefined) errors.push({ line: lineNo, message: `CBLOCK không hiểu "${tailC}"` });
        // RAM là 9-bit (0x000-0x1FF, 4 bank): KHÔNG cắt còn 8-bit.
        // Lỗi cũ: "v & 0xff" biến CBLOCK 0x110 (bank 2) thành 0x10
        // (bank 0), làm biến bank 2/3 chồng lên biến tạm __C_T0.. và
        // thanh ghi SFR, chương trình kẹt/currupt khi có 2 mảng cục bộ
        // lớn (text[] + title[]) đẩy biến sang bank 2.
        else cblockAddr = v & 0x1ff;
        lineInfo.push({ lineNo, directive: 'CBLOCK' }); continue;
      }
      if (firstTok === 'ENDC') {
        cblockAddr = null;
        lineInfo.push({ lineNo, directive: 'ENDC' }); continue;
      }
      if (cblockAddr !== null) {
        // Trong khối CBLOCK: mỗi dòng là 1 tên biến, chiếm 1 byte, địa chỉ tăng dần.
        // Cho phép "TEN:n" để giữ n byte (mặc định 1).
        const mRes = clean.match(/^([A-Za-z_][A-Za-z0-9_]*)(?::(\d+))?$/);
        if (mRes) {
          const up = mRes[1].toUpperCase();
          const n = mRes[2] ? parseInt(mRes[2], 10) : 1;
          if (up in symbols) errors.push({ line: lineNo, message: `Tên "${mRes[1]}" bị trùng trong CBLOCK` });
          else symbols[up] = cblockAddr;
          cblockAddr += n;
          lineInfo.push({ lineNo, directive: 'CBLOCK' }); continue;
        }
        errors.push({ line: lineNo, message: `CBLOCK không hiểu dòng: "${clean}"` });
        lineInfo.push({ lineNo }); continue;
      }
    }
    // Tách nhãn ở đầu: "LOOP:" hoặc "LOOP" đứng một mình / trước lệnh
    let rest = clean; let label = null;
    const mColon = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
    if (mColon) { label = mColon[1]; rest = mColon[2].trim(); }
    const info = { lineNo, label, addr: pc, radix };
    if (label) {
      const up = label.toUpperCase();
      if (up in labels) errors.push({ line: lineNo, message: `Nhãn "${label}" bị trùng` });
      labels[up] = pc; symbols[up] = pc;
    }
    if (!rest) { lineInfo.push(info); continue; }
    // Nhãn không dấu ':' đứng trước lệnh/directive: "LOOP MOVLW 0x10",
    // "MSG DB 'Hi'", "BUFFER RES 16" — tách nhãn ra rồi xử lý phần còn lại.
    // (EQU / VARIABLE / CONSTANT giữ nguyên dạng "TÊN <từ khoá> giá trị" nên
    // không tách ở đây, chúng tự lấy tên từ parts[0] bên dưới.)
    {
      // Chỉ tách "nhãn + lệnh" khi từ ĐẦU TIÊN không phải lệnh/chỉ thị:
      // "BANKSEL res" là lệnh BANKSEL với toán hạng là biến res, không phải
      // nhãn BANKSEL + chỉ thị RES (từ thứ hai trùng tên chỉ thị).
      const firstTok = rest.split(/\s+/)[0].toUpperCase();
      const mLbl = !DIRECTIVES.has(firstTok) && rest.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/);
      if (mLbl) {
        const second = mLbl[2].split(/\s+/)[0].toUpperCase();
        const isDirOrMn = MNEMONICS.has(second) || second === 'DB' || second === 'DW' || second === 'DATA'
          || second === 'DT' || second === 'DA' || second === 'RES' || second === 'FILL'
          || second === 'BANKSEL' || second === 'PAGESEL';
        if (isDirOrMn) {
          const lbl = mLbl[1];
          const up = lbl.toUpperCase();
          if (!(up in labels)) { labels[up] = info.addr; symbols[up] = info.addr; }
          info.label = lbl;
          rest = mLbl[2].trim();
        }
      }
    }
    const parts = rest.split(/\s+/);
    const first = parts[0].toUpperCase();
    const tail = rest.slice(parts[0].length).trim();
    // EQU: "TEN EQU giá trị" (nhãn nằm ở đầu dòng, không có dấu :) hoặc
    // "TEN: EQU giá trị" (nhãn đã tách bởi dấu :, tên nằm trong info.label)
    if (first === 'EQU') {
      const eqName = info.label || parts[0];
      const eqVal = info.label ? tail : parts.slice(2).join(' ');
      const v = parseNumberToken(eqVal, symbols, radix, pc);
      if (v === null || v === undefined) errors.push({ line: lineNo, message: `EQU không hiểu giá trị "${eqVal}"` });
      else { symbols[eqName.toUpperCase()] = v; }
      info.directive = 'EQU'; lineInfo.push(info); continue;
    }
    if (parts.length >= 3 && parts[1].toUpperCase() === 'EQU') {
      const v = parseNumberToken(parts.slice(2).join(' '), symbols, radix, pc);
      if (v === null || v === undefined) errors.push({ line: lineNo, message: `EQU không hiểu giá trị "${parts.slice(2).join(' ')}"` });
      else { symbols[parts[0].toUpperCase()] = v; }
      info.directive = 'EQU'; lineInfo.push(info); continue;
    }
    // VARIABLE / CONSTANT: "TÊN VARIABLE giá trị" / "TÊN CONSTANT giá trị"
    // (tên nằm ở parts[0], giống EQU). Giá trị cho phép có dấu '=' ở đầu.
    if (parts.length >= 3 && (parts[1].toUpperCase() === 'VARIABLE' || parts[1].toUpperCase() === 'CONSTANT')) {
      let vcVal = parts.slice(2).join(' ').trim();
      if (vcVal.startsWith('=')) vcVal = vcVal.slice(1).trim();
      const v = parseNumberToken(vcVal, symbols, radix, pc);
      if (v === null || v === undefined) errors.push({ line: lineNo, message: `${parts[1].toUpperCase()} không hiểu giá trị "${vcVal}"` });
      else { symbols[parts[0].toUpperCase()] = v; }
      info.directive = parts[1].toUpperCase(); lineInfo.push(info); continue;
    }
    if (first === 'VARIABLE' || first === 'CONSTANT') {
      // Dạng "TÊN: VARIABLE giá trị" (nhãn đã tách bởi dấu :)
      if (!info.label) { errors.push({ line: lineNo, message: `${first} cần tên biến (viết "TÊN ${first} giá trị")` }); lineInfo.push(info); continue; }
      let vcVal = tail.trim();
      if (vcVal.startsWith('=')) vcVal = vcVal.slice(1).trim();
      const v = parseNumberToken(vcVal, symbols, radix, pc);
      if (v === null || v === undefined) errors.push({ line: lineNo, message: `${first} không hiểu giá trị "${vcVal}"` });
      else { symbols[info.label.toUpperCase()] = v; }
      info.directive = first; lineInfo.push(info); continue;
    }
    if (first === 'ORG') {
      const v = parseNumberToken(tail, symbols, radix, pc);
      if (v === null || v === undefined) errors.push({ line: lineNo, message: `ORG không hiểu "${tail}"` });
      else if (v >= 0x2100) errors.push({ line: lineNo, message: `ORG 0x${v.toString(16).toUpperCase()} là vùng dữ liệu EEPROM (0x2100+), chưa được hỗ trợ — ghi EEPROM bằng EECON1/EEADR trong code thay vì nạp sẵn` });
      else pc = v & 0x1fff;
      info.directive = 'ORG'; info.addr = pc; lineInfo.push(info); continue;
    }
    if (first === 'END') { info.directive = 'END'; lineInfo.push(info); break; }
    // __CONFIG / CONFIG: CHẤP NHẬN nhưng KHÔNG ĐÁNH GIÁ giá trị (dòng
    // này toàn ký hiệu chưa định nghĩa trong assembler, vd
    // "__CONFIG _HS_OSC & _WDT_OFF" — không có bảng ký hiệu _HS_OSC...),
    // nên bit FOSC trong code nguồn KHÔNG chọn chế độ dao động ở đây.
    // Chế độ dao động duy nhất được mô phỏng là THẠCH ANH (HS/XT — xem
    // configFoscMode ở dưới): xung nhịp luôn lấy từ thạch anh trên bàn
    // (crystalFreq trong bench-model.js), không lấy từ từ cấu hình.
    // LP (thạch anh 32kHz, tiết kiệm điện) và RC (điện trở + tụ trên
    // OSC1, không có thạch anh) KHÔNG được mô phỏng — code chọn RC/LP
    // vẫn dịch được nhưng chip chỉ chạy khi có thạch anh nối đúng strip
    // OSC1/OSC2, như chip chọn HS/XT. Từ cấu hình trong file .hex thì
    // parseIntelHex vẫn đọc word 0x2007 vào cpu.config (để exportHex
    // giữ nguyên khi xuất lại), nhưng cũng không dùng nó để chọn dao động.
    if (first === '__CONFIG' || first === 'CONFIG') { info.directive = 'CONFIG'; lineInfo.push(info); continue; }
    if (first === 'LIST' || first === '#INCLUDE' || first === 'INCLUDE') { info.directive = 'IGNORE'; lineInfo.push(info); continue; }
    // Chỉ thị chỉ ảnh hưởng listing / không ảnh hưởng code: bỏ qua an toàn.
    if (first === 'PROCESSOR' || first === 'ERRORLEVEL' || first === 'TITLE' || first === 'PAGE'
      || first === 'SUBTITLE' || first === 'MESSG' || first === 'EXPAND' || first === 'NOEXPAND'
      || first === 'NOLIST' || first === 'SET') { info.directive = 'IGNORE'; lineInfo.push(info); continue; }
    // RADIX: đổi cơ số mặc định cho số trần (DEC/HEX/OCT/BIN hoặc 10/16/8/2).
    if (first === 'RADIX') {
      const rUp = tail.toUpperCase();
      const rMap = { DEC: 10, HEX: 16, OCT: 8, BIN: 2, '10': 10, '16': 16, '8': 8, '2': 2 };
      if (rUp in rMap) radix = rMap[rUp];
      else errors.push({ line: lineNo, message: `RADIX không hiểu "${tail}" (dùng DEC, HEX, OCT hoặc BIN)` });
      info.directive = 'RADIX'; lineInfo.push(info); continue;
    }
    // Khối chưa hỗ trợ: báo lỗi rõ ràng (không phải "Không hiểu dòng") rồi bỏ
    // qua tới từ khoá đóng khối tương ứng.
    if (first === 'MACRO') {
      errors.push({ line: lineNo, message: `MACRO chưa được hỗ trợ — viết thẳng code ra thay vì dùng macro, hoặc chia macro thành chương trình con (CALL/RETURN)` });
      skipDepth = 1; skipKind = 'MACRO'; lineInfo.push({ lineNo, directive: 'MACRO' }); continue;
    }
    if (first === 'IF') {
      errors.push({ line: lineNo, message: `IF/ELSE/ENDIF (dịch có điều kiện) chưa được hỗ trợ — tách thành 2 bản code riêng, hoặc dùng EQU rồi sửa tay giá trị` });
      skipDepth = 1; skipKind = 'IF'; lineInfo.push({ lineNo, directive: 'IF' }); continue;
    }
    if (first === 'WHILE') {
      errors.push({ line: lineNo, message: `WHILE/ENDW (lặp lúc dịch) chưa được hỗ trợ — viết lặp lại bằng tay, hoặc dùng DB/DW liệt kê giá trị` });
      skipDepth = 1; skipKind = 'WHILE'; lineInfo.push({ lineNo, directive: 'WHILE' }); continue;
    }
    if (first === '#IFDEF' || first === '#IFNDEF') {
      errors.push({ line: lineNo, message: `${first}/#ELSE/#ENDIF chưa được hỗ trợ — bỏ khối điều kiện, chỉ giữ nhánh code cần dùng` });
      skipDepth = 1; skipKind = 'IFDEF'; lineInfo.push({ lineNo, directive: 'IFDEF' }); continue;
    }
    if (first === 'ENDM' || first === 'ENDIF' || first === 'ENDW' || first === '#ENDIF' || first === 'ELSE' || first === '#ELSE') {
      errors.push({ line: lineNo, message: `${first} không có ${first === 'ENDM' ? 'MACRO' : first === 'ENDIF' || first === '#ENDIF' ? 'IF/#IFDEF' : first === 'ENDW' ? 'WHILE' : 'IF'} tương ứng (khối mở đã bị bỏ qua hoặc thiếu)` });
      lineInfo.push(info); continue;
    }
    if (first === 'DE') {
      errors.push({ line: lineNo, message: `DE (dữ liệu EEPROM nạp sẵn) chưa được hỗ trợ — ghi EEPROM bằng EECON1/EEADR trong code` });
      lineInfo.push(info); continue;
    }
    if (first === 'ERROR') {
      errors.push({ line: lineNo, message: `ERROR (theo code): ${tail || '(không có thông báo)'}` });
      lineInfo.push(info); continue;
    }
    if (first === 'BANKSEL') {
      info.mnemonic = 'BANKSEL'; info.ops = splitOperands(tail); info.size = 2; info.addr = pc;
      pc += 2; lineInfo.push(info); continue;
    }
    if (first === 'PAGESEL') {
      // PAGESEL nhãn: đặt PCLATH bit 3-4 theo trang (bit 11-12) của nhãn (2 lệnh).
      info.mnemonic = 'PAGESEL'; info.ops = splitOperands(tail); info.size = 2; info.addr = pc;
      pc += 2; lineInfo.push(info); continue;
    }
    if (first === 'RES') {
      // RES n: giữ n word (điền 0). Nhãn đứng trước (nếu có) đã tách ở trên.
      const v = parseNumberToken(tail, symbols, radix, pc);
      if (v === null || v === undefined || v < 0) errors.push({ line: lineNo, message: `RES không hiểu "${tail}"` });
      else { info.mnemonic = 'RES'; info.ops = [String(v)]; info.size = v; info.addr = pc; pc += v; }
      lineInfo.push(info); continue;
    }
    if (first === 'FILL') {
      // FILL giá trị, số lượng: điền n word bằng giá trị cho trước.
      const fOps = splitOperands(tail);
      const fv = fOps.length >= 1 ? parseNumberToken(fOps[0], symbols, radix, pc) : null;
      const fn = fOps.length >= 2 ? parseNumberToken(fOps[1], symbols, radix, pc) : null;
      if (fv === null || fv === undefined || fn === null || fn === undefined || fn < 0) errors.push({ line: lineNo, message: `FILL cần dạng: FILL giá_trị, số_lượng` });
      else { info.mnemonic = 'FILL'; info.ops = [String(fv), String(fn)]; info.size = fn; info.addr = pc; pc += fn; }
      lineInfo.push(info); continue;
    }
    if (first === 'DA') {
      // DA "chuỗi": nén 2 ký tự vào 1 word (ký tự đầu ở byte thấp).
      const strMatch = tail.match(/"([^"]*)"/);
      const text = strMatch ? strMatch[1] : tail;
      info.mnemonic = 'DA'; info.ops = [text]; info.size = Math.ceil(text.length / 2); info.addr = pc;
      pc += info.size; lineInfo.push(info); continue;
    }
    if (first === 'DB' || first === 'DW' || first === 'DATA') {
      info.mnemonic = first; info.ops = splitOperands(tail); info.size = info.ops.length; info.addr = pc;
      pc += info.ops.length; lineInfo.push(info); continue;
    }
    if (first === 'DT') { // DT "chuỗi": mỗi ký tự -> 1 word (RETLW-style data)
      const strMatch = tail.match(/"([^"]*)"/);
      const text = strMatch ? strMatch[1] : tail;
      info.mnemonic = 'DT'; info.ops = [text]; info.size = text.length; info.addr = pc;
      pc += text.length; lineInfo.push(info); continue;
    }
    if (MNEMONICS.has(first)) {
      info.mnemonic = first; info.ops = splitOperands(tail); info.size = 1; info.addr = pc;
      pc += 1; lineInfo.push(info); continue;
    }
    // Nhãn đứng một mình trên dòng (không có dấu ':'): "LOOP"
    if (parts.length === 1) {
      const up = parts[0].toUpperCase();
      if (!(up in labels)) { labels[up] = info.addr; symbols[up] = info.addr; }
      info.label = parts[0];
      lineInfo.push(info); continue;
    }
    // Nhãn không có dấu ':' đứng trước lệnh: "LOOP MOVLW 0x10"
    if (parts.length >= 2 && MNEMONICS.has(parts[1].toUpperCase())) {
      const lbl = parts[0];
      const up = lbl.toUpperCase();
      if (!(up in labels)) { labels[up] = info.addr; symbols[up] = info.addr; }
      info.label = lbl;
      info.mnemonic = parts[1].toUpperCase();
      info.ops = splitOperands(rest.slice(parts[0].length + parts[1].length).trim());
      info.size = 1; info.addr = pc; pc += 1; lineInfo.push(info); continue;
    }
    errors.push({ line: lineNo, message: `Không hiểu dòng: "${clean}"` });
    lineInfo.push(info);
  }

  // --- Chèn PAGESEL tự động (điểm cố định) trước khi mã hoá: mọi
  // CALL/GOTO qua trang 2048 từ đều cần PCLATH đúng, xem ghi chú ở
  // autoPageSel. Sau bước này địa chỉ nhãn là cuối cùng.
  autoPageSel(lineInfo, labels, symbols, errors);

  // --- Pass 2: mã hoá ---
  const program = new Uint16Array(8192);
  const lineToAddr = new Map(); const addrToLine = new Map();
  const listing = [];
  for (const info of lineInfo) {
    if (info.directive === 'END') break;
    if (!info.mnemonic) continue;
    if (info.mnemonic === 'BANKSEL') {
      const target = parseNumberToken(info.ops[0] || '', symbols, info.radix || 10, info.addr);
      if (target === undefined || target === null) {
        errors.push({ line: info.lineNo, message: `BANKSEL không hiểu "${info.ops[0] || ''}"` });
        continue;
      }
      const bank = bankOfAddress(target);
      const ops = [
        0x1000 | (ST_RP0 << 7) | 0x03, // BCF/BSF STATUS,RP0
        0x1000 | (ST_RP1 << 7) | 0x03,
      ];
      // Mã hoá: BCF = 0x1000|..., BSF = 0x1400|...
      const c0 = ((bank & 1) ? 0x1400 : 0x1000) | (ST_RP0 << 7) | 0x03;
      const c1 = ((bank & 2) ? 0x1400 : 0x1000) | (ST_RP1 << 7) | 0x03;
      program[info.addr] = c0; program[info.addr + 1] = c1;
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      // Từ thứ 2 của BANKSEL thuộc cùng dòng nguồn (debugger dừng giữa
      // 2 từ vẫn phải báo đúng dòng).
      addrToLine.set(info.addr + 1, info.lineNo);
      listing.push({ addr: info.addr, code: c0, text: `BANKSEL ${info.ops[0]}`, line: info.lineNo });
      listing.push({ addr: info.addr + 1, code: c1, text: '', line: info.lineNo });
      continue;
    }
    if (info.mnemonic === 'PAGESEL') {
      const target = parseNumberToken(info.ops[0] || '', symbols, info.radix || 10, info.addr);
      if (target === undefined || target === null) {
        errors.push({ line: info.lineNo, message: `PAGESEL không hiểu "${info.ops[0] || ''}"` });
        continue;
      }
      const page = (target >> 11) & 3; // bit 11-12 của địa chỉ -> PCLATH bit 3-4
      const c0 = ((page & 1) ? 0x1400 : 0x1000) | (3 << 7) | 0x0a; // BSF/BCF PCLATH,3
      const c1 = ((page & 2) ? 0x1400 : 0x1000) | (4 << 7) | 0x0a; // BSF/BCF PCLATH,4
      program[info.addr] = c0; program[info.addr + 1] = c1;
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      // Từ thứ 2 của PAGESEL thuộc cùng dòng nguồn (debugger dừng giữa
      // 2 từ vẫn phải báo đúng dòng).
      addrToLine.set(info.addr + 1, info.lineNo);
      listing.push({ addr: info.addr, code: c0, text: `PAGESEL ${info.ops[0]}`, line: info.lineNo });
      listing.push({ addr: info.addr + 1, code: c1, text: '', line: info.lineNo });
      continue;
    }
    if (info.mnemonic === 'RES') {
      // Đã giữ chỗ ở pass 1, program mặc định là 0 (NOP) nên không cần ghi gì.
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      continue;
    }
    if (info.mnemonic === 'FILL') {
      const fv = parseInt(info.ops[0], 10), fn = parseInt(info.ops[1], 10);
      for (let idx = 0; idx < fn; idx++) program[info.addr + idx] = fv & 0x3fff;
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      continue;
    }
    if (info.mnemonic === 'DA') {
      const text = info.ops[0];
      for (let idx = 0; idx < text.length; idx += 2) {
        const lo = text.charCodeAt(idx) & 0xff;
        const hi = idx + 1 < text.length ? text.charCodeAt(idx + 1) & 0xff : 0;
        program[info.addr + (idx >> 1)] = ((hi << 8) | lo) & 0x3fff; // word 14-bit
      }
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      continue;
    }
    if (info.mnemonic === 'DB' || info.mnemonic === 'DW' || info.mnemonic === 'DATA') {
      info.ops.forEach((tok, idx) => {
        const v = parseNumberToken(tok, symbols, info.radix || 10, info.addr);
        if (v === null || v === undefined) errors.push({ line: info.lineNo, message: `DB/DW không hiểu "${tok}"` });
        else program[info.addr + idx] = v & 0x3fff;
      });
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      continue;
    }
    if (info.mnemonic === 'DT') {
      const text = info.ops[0];
      for (let idx = 0; idx < text.length; idx++) program[info.addr + idx] = text.charCodeAt(idx) & 0x3fff;
      lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
      continue;
    }
    const r = encodeInstruction(info.mnemonic, info.ops, symbols, info.lineNo, info.radix || 10, info.addr);
    if (r.error) { errors.push({ line: info.lineNo, message: r.error }); continue; }
    program[info.addr] = r.code;
    lineToAddr.set(info.lineNo, info.addr); addrToLine.set(info.addr, info.lineNo);
    listing.push({ addr: info.addr, code: r.code, text: `${info.mnemonic}${info.ops.length ? ' ' + info.ops.join(', ') : ''}`, line: info.lineNo });
  }
  return { program, errors, labels, lineToAddr, addrToLine, listing };
}

// ---------------------------------------------------------------------------
// DISASSEMBLER: opcode 14-bit -> chuỗi gợi nhớ (phục vụ panel Listing)
// ---------------------------------------------------------------------------
const BYTE_MN = { 0x07: 'ADDWF', 0x05: 'ANDWF', 0x09: 'COMF', 0x03: 'DECF', 0x0b: 'DECFSZ', 0x0a: 'INCF', 0x0f: 'INCFSZ', 0x04: 'IORWF', 0x08: 'MOVF', 0x0d: 'RLF', 0x0c: 'RRF', 0x02: 'SUBWF', 0x0e: 'SWAPF', 0x06: 'XORWF' };
const REG_NAME_BY_ADDR = {};
for (const [k, v] of Object.entries(REGISTERS)) REG_NAME_BY_ADDR[v] = k;

export function disassemble(op, addr = 0) {
  op &= 0x3fff;
  const f = op & 0x7f, d = (op >> 7) & 1, b = (op >> 7) & 7;
  const fname = REG_NAME_BY_ADDR[f] || ('0x' + f.toString(16).toUpperCase().padStart(2, '0'));
  const dst = d ? 'F' : 'W';
  if (op === 0x0000) return 'NOP';
  if (op === 0x0008) return 'RETURN';
  if (op === 0x0009) return 'RETFIE';
  if (op === 0x0063) return 'SLEEP';
  if (op === 0x0064) return 'CLRWDT';
  if (op === 0x0100) return 'CLRW';
  if ((op & 0xff80) === 0x0080) return `MOVWF ${fname}`;
  if ((op & 0xff80) === 0x0180) return `CLRF ${fname}`;
  if ((op & 0x3f00) === 0x3000) return `MOVLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3400) return `RETLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3e00) return `ADDLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3c00) return `SUBLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3900) return `ANDLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3800) return `IORLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3f00) === 0x3a00) return `XORLW 0x${(op & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  if ((op & 0x3800) === 0x2000) return `CALL 0x${(op & 0x7ff).toString(16).toUpperCase().padStart(3, '0')}`;
  if ((op & 0x3800) === 0x2800) return `GOTO 0x${(op & 0x7ff).toString(16).toUpperCase().padStart(3, '0')}`;
  if ((op & 0x3c00) === 0x1000) return `BCF ${fname}, ${b}`;
  if ((op & 0x3c00) === 0x1400) return `BSF ${fname}, ${b}`;
  if ((op & 0x3c00) === 0x1800) return `BTFSC ${fname}, ${b}`;
  if ((op & 0x3c00) === 0x1c00) return `BTFSS ${fname}, ${b}`;
  const top = (op >> 8) & 0x3f;
  if (top in BYTE_MN) return `${BYTE_MN[top]} ${fname}, ${dst}`;
  return `DW 0x${op.toString(16).toUpperCase().padStart(4, '0')}`;
}

function isTwoCycle(op) {
  op &= 0x3fff;
  if (op === 0x0008 || op === 0x0009) return true;
  if ((op & 0x3800) === 0x2000 || (op & 0x3800) === 0x2800) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Chế độ dao động theo word cấu hình 0x2007 (bit FOSC1:FOSC0, datasheet
// §14.1): 00 = LP, 01 = XT, 10 = HS, 11 = RC. Chỉ để ĐỌC/GHI CHÚ —
// simulator KHÔNG dùng nó để chọn dao động (xem ghi chú ở __CONFIG
// trong assemble()): HS và XT đều là thạch anh nên cùng chạy bằng tần số
// thạch anh trên bàn (crystalFreq); LP và RC KHÔNG được mô phỏng. Trả về
// 'LP' | 'XT' | 'HS' | 'RC' ('HS' khi word chưa hợp lệ/về mặc định).
// ---------------------------------------------------------------------------
export function configFoscMode(config = 0x3fff) {
  const fosc = (Number(config) || 0) & 0x03;
  return fosc === 0 ? 'LP' : fosc === 1 ? 'XT' : fosc === 2 ? 'HS' : 'RC';
}

// ---------------------------------------------------------------------------
// CPU PIC16F877A
// ---------------------------------------------------------------------------
export class PIC16F877A {
  constructor() {
    this.program = new Uint16Array(8192);
    this.config = 0x3fff;
    this.lcd = new LCD();
    this.wiring = null; // cấu hình ngoại vi từ netlist breadboard (wiring.js); null = đấu cứng cũ
    this.analogVolts = [0, 0, 0, 0, 0, 0, 0, 0]; // AN0..AN7 (V)
    // Điện áp mạch đã giải tại từng chân input ('port:bit' -> volts):
    // đặt bởi applySolvedVoltages (từ solver, qua app.js) cho net KHÔNG
    // chứa chân PIC output (net có output thì pinLevel theo live, không
    // snapshot để khỏi stale). pinLevel đọc theo thứ tự: theo chân
    // output cùng net (live) -> netVoltage ngưỡng hoá ~2,5V -> VCC/GND
    // trong net -> portInput. Thứ tự này quan trọng: netlist (wiring.js)
    // nối strip qua ĐIỆN TRỞ như dây nên net của điểm giữa cầu phân áp
    // chứa cả VCC lẫn GND trong mapping — chỉ solver mới biết điện áp
    // thật (2,5V), nên netVoltage phải thắng VCC/GND của mapping.
    this.netVoltage = new Map();
    this._netById = null; // Map root net -> net (tra nhanh trong pinLevel)
    this.txLog = [];        // mã ký tự đã phát qua TX
    this.onTx = null;       // callback(code) khi CPU phát 1 ký tự
    this.onLcd = null;
    // Bàn phím ma trận đang nhấn: id bàn phím -> {row, col} (0..3) hoặc
    // null (không nhấn phím nào). Đặt bằng setKeypadPressed (xem dưới);
    // pinLevel dùng nó để tính mức cột khi CPU đọc (xem pinLevel).
    this.keypadPressed = new Map();
    // Nguồn của chip (Issue 8): powered=false khi VDD chưa nối rail có
    // điện / PSU 0V / quá 5.5V; mclrLow=true khi MCLR nối về GND. Đặt
    // bởi applyPowerState (từ kết quả solveCircuit, qua app.js) — mặc
    // định coi như có nguồn 5V, MCLR cao (test lõi không có bench vẫn
    // chạy như trước). reset()/loadProgram KHÔNG đổi 3 trường này (trạng
    // thái nguồn thuộc về bàn, không thuộc về chương trình).
    this.powered = true;
    this.supplyVolts = 5;
    this.mclrLow = false;
    // Nguồn của LCD (VDD/VSS): đặt bởi applySolvedVoltages (từ kết
    // quả solveCircuit, qua app.js) — undefined = solver chưa chạy
    // (test lõi không có bench): lcdTick chạy như cũ (coi như có
    // nguồn). false = LCD chưa nối nguồn (VDD < 2V hoặc VSS không về
    // 0): lcdTick bỏ qua, màn hình trống. Thuộc về bàn, không thuộc
    // về chương trình — reset()/loadProgram KHÔNG đổi trường này.
    // DDRAM/CGRAM được GIỮ khi mất nguồn (đơn giản hoá so với HD44780
    // thật — để khi có nguồn trở lại thì chữ cũ hiện lại ngay mà không
    // cần nạp lại code; code lab chỉ init LCD 1 lần lúc khởi động).
    this.lcdPowered = undefined;
    // EEPROM dữ liệu (256 byte): KHÔNG xoá khi reset (như phần cứng thật,
    // dữ liệu ghi rồi vẫn còn sau khi nạp lại code). Xoá tay bằng loadEeprom([]).
    this.eeprom = new Uint8Array(256);
    this.eeUnlock = 0;      // 0=chưa mở, 1=đã ghi 0x55, 2=đã ghi 0x55+0xAA
    this.eeWriteCountdown = 0; // chu kỳ lệnh còn lại của lần ghi EEPROM đang chạy
    this.eeWriteAddr = 0; this.eeWriteData = 0; // chốt khi bắt đầu ghi
    this.reset();
  }

  reset() {
    this.ram = new Uint8Array(512);
    this.pc = 0; this.w = 0; this.cycles = 0; this.halted = false; this.sleeping = false;
    this.stack = new Uint16Array(8); this.sp = 0;
    this.sfr = {
      STATUS: 0x18, PCLATH: 0, FSR: 0, INTCON: 0, OPTION: 0xff, TMR0: 0,
      TMR1L: 0, TMR1H: 0, T1CON: 0, TMR2: 0, T2CON: 0, PR2: 0xff,
      PIR1: 0, PIR2: 0, PIE1: 0, PIE2: 0, PCON: 0,
      TXSTA: 0x02, RCSTA: 0, SPBRG: 0, TXREG: 0, RCREG: 0,
      ADRESH: 0, ADRESL: 0, ADCON0: 0, ADCON1: 0,
      SSPBUF: 0, SSPCON: 0, SSPADD: 0, SSPSTAT: 0, SSPCON2: 0,
      CCPR1L: 0, CCPR1H: 0, CCP1CON: 0, CCPR2L: 0, CCPR2H: 0, CCP2CON: 0,
      CMCON: 0x07, CVRCON: 0,
      EEDATA: 0, EEADR: 0, EECON1: 0, EECON2: 0, EEDATH: 0, EEADRH: 0,
    };
    this.portLatch = [0, 0, 0, 0, 0];
    this.portInput = [0x3f, 0xff, 0xff, 0xff, 0x07]; // mức ngoài: nút nhấn có pull-up -> 1
    this.tris = [0x3f, 0xff, 0xff, 0xff, 0x07];
    this.txEmpty = true; this.rxReady = false;
    this.adcCountdown = 0;
    this.eeUnlock = 0; this.eeWriteCountdown = 0; // ghi EEPROM đang chạy thì huỷ
    this.ccp1Pwm = 0; this.ccp2Pwm = 0; // mức ra PWM tức thời (CCP1->RC2, CCP2->RC1)
    this.tmr0Prescale = 0; this.tmr1Prescale = 0; this.tmr2Prescale = 0; this.tmr2Postscale = 0;
    this.prevRB0 = 1; this.prevRB47 = 0xf0;
    this.prevE = 0;
    this._lcdNibble = null; // nibble cao đang chờ nibble thấp (LCD 4-bit)
    this.lcd.reset();
    this.txLog = [];
  }

  // Chip có đang giữ ở reset không: mất nguồn (VDD chưa nối rail có
  // điện, PSU 0V hoặc quá 5.5V) hoặc MCLR ở mức thấp. Giữ reset thì PC=0,
  // không chạy chu kỳ nào (xem step()).
  isHeldInReset() { return !this.powered || this.mclrLow; }

  loadProgram(program, config = 0x3fff) {
    this.program = program;
    // config chỉ lưu lại (vd exportHex giữ nguyên word 0x2007); bit FOSC
    // trong config KHÔNG chọn chế độ dao động — xung nhịp luôn lấy từ
    // thạch anh trên bàn (crystalFreq), xem configFoscMode.
    this.config = config;
    this.reset();
  }

  // --- Thời gian mô phỏng: 1 chu kỳ lệnh = 4 chu kỳ clock ---
  // Không có xung (clockHz = 0, vd chưa có thạch anh nối đúng strip OSC)
  // thì thời gian mô phỏng đứng yên ở 0 — không chia cho 0 (Infinity/NaN).
  get simTimeUs() {
    if (!Number.isFinite(this.clockHz) || this.clockHz <= 0) return 0;
    return (this.cycles * 4 * 1e6) / this.clockHz;
  }
  clockHz = 4000000;

  bank() { return (this.sfr.STATUS >> 5) & 3; }

  // Đọc file register (địa chỉ 7-bit trong bank hiện tại)
  readFile(addr7) {
    addr7 &= 0x7f;
    if (addr7 === 0x00) return this.readIndirect();
    const name = SFR_MAP[this.bank()][addr7];
    if (name) return this.readSFR(name);
    // GPR: bank*128 + addr, vùng 0x70-0x7F là RAM chung mọi bank
    const phys = addr7 >= 0x70 ? addr7 : this.bank() * 0x80 + addr7;
    return this.ram[phys];
  }

  writeFile(addr7, value) {
    addr7 &= 0x7f; value &= 0xff;
    if (addr7 === 0x00) { this.writeIndirect(value); return; }
    const name = SFR_MAP[this.bank()][addr7];
    if (name) { this.writeSFR(name, value); return; }
    const phys = addr7 >= 0x70 ? addr7 : this.bank() * 0x80 + addr7;
    this.ram[phys] = value;
  }

  readIndirect() {
    const addr = (((this.sfr.STATUS >> 7) & 1) << 8) | (this.sfr.FSR & 0xff);
    if (addr === 0) return 0;
    if (addr < 0x20) return 0; // trỏ vào vùng SFR: bỏ qua cho đơn giản
    return this.ram[addr & 0x1ff];
  }
  writeIndirect(value) {
    const addr = (((this.sfr.STATUS >> 7) & 1) << 8) | (this.sfr.FSR & 0xff);
    if (addr === 0 || addr < 0x20) return;
    this.ram[addr & 0x1ff] = value & 0xff;
  }

  readPort(i) {
    let v = 0;
    for (let b = 0; b < PORT_BITS[i]; b++) v |= this.pinLevel(i, b) << b;
    return v;
  }
  // Mức chân thật (kể cả input): dùng cho GPIO Inspector / Logic analyzer.
  // PWM của CCP chiếm chân (bất chấp TRISC): CCP1 -> RC2, CCP2 -> RC1.
  // Bàn phím ma trận: cột là input có pull-up (mức 1) trừ khi phím đang
  // nhấn nối cột đó với 1 hàng đang là output mức 0 thì cột đọc 0. Tính
  // ngay lúc đọc (không qua portInput) để luôn đồng bộ với vòng quét hàng
  // của CPU — quét hàng đổi liên tục theo từng lệnh nên không thể cập nhật
  // trước bằng setPinInput như nút nhấn.
  pinLevel(portIdx, bit) {
    if (portIdx === 2 && bit === 2 && (this.sfr.CCP1CON & 0x0f) === 0x0c) return this.ccp1Pwm;
    if (portIdx === 2 && bit === 1 && (this.sfr.CCP2CON & 0x0f) === 0x0c) return this.ccp2Pwm;
    if (((this.tris[portIdx] >> bit) & 1) === 1) {
      const kps = this.wiring && this.wiring.keypads;
      if (kps) {
        for (const kp of kps) {
          const c = kp.cols.findIndex((p) => p && p.port === portIdx && p.bit === bit);
          if (c < 0) continue;
          const pressed = this.keypadPressed.get(kp.id);
          if (pressed && pressed.col === c) {
            const rowPin = kp.rows[pressed.row];
            if (rowPin && ((this.tris[rowPin.port] >> rowPin.bit) & 1) === 0
              && ((this.portLatch[rowPin.port] >> rowPin.bit) & 1) === 0) return 0;
          }
          return 1; // cột có pull-up
        }
      }
      // Thứ tự đọc chân input (xem ghi chú ở netVoltage): (1) theo chân
      // PIC output cùng net — live, kể cả nối qua điện trở; (2) điện áp
      // mạch đã giải (netVoltage) ngưỡng hoá ~2,5V — thắng VCC/GND của
      // mapping vì mapping nối strip qua điện trở như dây (vd điểm giữa
      // cầu phân áp chứa cả VCC lẫn GND trong mapping nhưng thực tế chỉ
      // 2,5V); (3) VCC/GND trong net (khi chưa có solver); (4) portInput
      // (nút nhấn / thả nổi).
      const net = this.netOfPin(portIdx, bit);
      if (net) {
        const outLevel = this.followOutputInNet(net, portIdx, bit);
        if (outLevel !== null) return outLevel;
      }
      const nv = this.netVoltage.get(portIdx + ':' + bit);
      if (nv !== undefined) return nv >= 2.5 ? 1 : 0;
      if (net) {
        if (net.members.includes('VCC')) return 1;
        if (net.members.includes('GND')) return 0;
      }
      return (this.portInput[portIdx] >> bit) & 1;
    }
    return (this.portLatch[portIdx] >> bit) & 1;
  }
  // Net chứa 1 chân PIC theo wiring (null nếu chưa có wiring / chân
  // không thuộc net nào). Dùng chung cho pinLevel.
  netOfPin(portIdx, bit) {
    const w = this.wiring;
    if (!w || !w.netOf || !w.nets) return null;
    const root = w.netOf.get('PIC.' + picIdOf(portIdx, bit));
    if (root === undefined) return null;
    return (this._netById ? this._netById.get(root) : w.nets.find((n) => n.id === root)) || null;
  }
  // Mức của chân PIC OUTPUT cùng net với chân input đang đọc (trừ chính
  // nó): null nếu không có. Chỉ theo chân OUTPUT: pinLevel của output
  // trả latch trực tiếp nên không đệ quy (không có vòng input -> input).
  // Chỉ đọc, không ghi portInput: nút nhấn vẫn đi qua setPinInput như
  // cũ (xem applyButtonToCpu), và thứ tự trong bench.js (syncToCpu
  // trước rồi mới pressButton) làm 2 đường này cho cùng 1 mức nên không
  // xung đột. Nút nhấn đang nhấn cũng đóng mạch trong netlist nên net
  // của chân lúc đó chứa GND/VCC và cho đúng mức nhấn — kể cả nút nối
  // 2 chân PIC với nhau (trường hợp applyButtonToCpu không biết mức đầu
  // kia, vì otherLevel chỉ nhìn VCC/GND).
  followOutputInNet(net, portIdx, bit) {
    if (!net) return null;
    for (const m of net.members) {
      if (!m.startsWith('PIC.')) continue;
      const other = parsePicPinId(m.slice(4));
      if (!other || (other.port === portIdx && other.bit === bit)) continue;
      if (((this.tris[other.port] >> other.bit) & 1) === 0) {
        // Chip mất nguồn: chân output không lái net (trở kháng cao) nên
        // không theo mức latch cũ của nó.
        if (!this.powered) continue;
        return this.pinLevel(other.port, other.bit);
      }
    }
    return null;
  }
  pinDirection(portIdx, bit) {
    if (portIdx === 2 && bit === 2 && (this.sfr.CCP1CON & 0x0f) === 0x0c) return 'out';
    if (portIdx === 2 && bit === 1 && (this.sfr.CCP2CON & 0x0f) === 0x0c) return 'out';
    return ((this.tris[portIdx] >> bit) & 1) ? 'in' : 'out';
  }

  readSFR(name) {
    switch (name) {
      case 'PCL': return this.pc & 0xff;
      case 'STATUS': return this.sfr.STATUS;
      case 'FSR': return this.sfr.FSR;
      case 'PCLATH': return this.sfr.PCLATH;
      case 'INTCON': return this.sfr.INTCON;
      case 'OPTION_REG': return this.sfr.OPTION;
      case 'TMR0': return this.sfr.TMR0;
      case 'PORTA': case 'PORTB': case 'PORTC': case 'PORTD': case 'PORTE':
        return this.readPort(PORT_NAMES.indexOf(name));
      case 'TRISA': case 'TRISB': case 'TRISC': case 'TRISD': case 'TRISE':
        return this.tris[PORT_NAMES.indexOf(name.replace('TRIS', 'PORT'))];
      case 'PIR1': {
        let v = this.sfr.PIR1 & 0xcf; // giữ ADIF/PSPIF/TMR1IF/TMR2IF/CCP1IF/SSPIF, bỏ TXIF/RCIF cũ để tính lại
        if (this.txEmpty) v |= 0x10;
        if (this.rxReady) v |= 0x20;
        return v;
      }
      case 'TXSTA': return (this.sfr.TXSTA & 0xfd) | (this.txEmpty ? 0x02 : 0);
      case 'RCREG': { const v = this.sfr.RCREG; this.rxReady = false; return v; }
      case 'EECON2': return 0; // thanh ghi chỉ ghi (chuỗi mở khoá), đọc về 0
      default: return this.sfr[name] ?? 0;
    }
  }

  writeSFR(name, value) {
    value &= 0xff;
    switch (name) {
      case 'PCL':
        this.pc = ((this.sfr.PCLATH & 0x1f) << 8) | value; return;
      case 'STATUS': this.sfr.STATUS = value; return;
      case 'FSR': this.sfr.FSR = value; return;
      case 'PCLATH': this.sfr.PCLATH = value & 0x1f; return;
      case 'INTCON': this.sfr.INTCON = value; return;
      case 'OPTION_REG': this.sfr.OPTION = value; return;
      case 'TMR0': this.sfr.TMR0 = value; this.tmr0Prescale = 0; return;
      case 'PORTA': case 'PORTB': case 'PORTC': case 'PORTD': case 'PORTE': {
        const i = PORT_NAMES.indexOf(name);
        const mask = (1 << PORT_BITS[i]) - 1;
        this.portLatch[i] = value & mask;
        this.lcdTick(); // LCD chốt theo cạnh lên của E — chân E có thể đã đổi dây
        return;
      }
      case 'TRISA': case 'TRISB': case 'TRISC': case 'TRISD': case 'TRISE': {
        const i = PORT_NAMES.indexOf(name.replace('TRIS', 'PORT'));
        this.tris[i] = value & ((1 << PORT_BITS[i]) - 1);
        return;
      }
      case 'TXREG': {
        this.sfr.TXREG = value;
        if ((this.sfr.TXSTA & 0x20) && (this.sfr.RCSTA & 0x80)) {
          // TXEN=1 và SPEN=1: phát ngay (mô phỏng ở mức ký tự, đủ cho terminal)
          this.txEmpty = false;
          this.txLog.push(value);
          if (this.onTx) this.onTx(value);
          this.txEmpty = true;
        }
        return;
      }
      case 'PIR1': this.sfr.PIR1 = value & 0xcf; return; // TXIF/RCIF chỉ đọc
      case 'EECON2': {
        // Chuỗi mở khoá ghi EEPROM: phải ghi 0x55 rồi 0xAA, ghi khác -> reset.
        if (value === 0x55) this.eeUnlock = 1;
        else if (value === 0xaa && this.eeUnlock === 1) this.eeUnlock = 2;
        else this.eeUnlock = 0;
        this.sfr.EECON2 = value; return;
      }
      case 'EECON1': {
        this.sfr.EECON1 = value;
        // Đọc EEPROM dữ liệu: RD=1, EEPGD=0 -> EEDATA = eeprom[EEADR], RD tự xoá.
        if ((value & 0x01) && !(value & 0x80)) {
          this.sfr.EEDATA = this.eeprom[this.sfr.EEADR & 0xff];
          this.sfr.EECON1 &= ~0x01;
        }
        // Ghi EEPROM dữ liệu: WR=1, WREN=1, EEPGD=0, đã mở khoá 0x55/0xAA.
        // Ghi mất ~4ms (4000 chu kỳ lệnh @4MHz): WR giữ 1 trong lúc ghi, xong
        // phần cứng tự xoá WR và đặt EEIF. Không mở khoá đúng -> không ghi.
        if ((value & 0x02) && (value & 0x04) && !(value & 0x80) && this.eeUnlock === 2) {
          this.eeWriteAddr = this.sfr.EEADR & 0xff;
          this.eeWriteData = this.sfr.EEDATA;
          this.eeWriteCountdown = 4000;
          this.eeUnlock = 0;
        }
        return;
      }
      case 'ADCON0': {
        const wasGo = (this.sfr.ADCON0 >> 2) & 1; // GO là bit 2 (DS30292D: ADCON0 bit 2)
        this.sfr.ADCON0 = value;
        if (!wasGo && ((value >> 2) & 1) && (value & 1)) {
          this.adcCountdown = 20; // ~20 chu kỳ lệnh cho một lần chuyển đổi
        }
        return;
      }
      default: this.sfr[name] = value; return;
    }
  }

  // Cấu hình ngoại vi từ netlist breadboard (resolvePeripherals trong wiring.js).
  // Gọi sau mỗi lần đổi dây; reset/loadProgram không xoá wiring.
  setWiring(mapping) {
    this.wiring = mapping || null;
    // Tra net nhanh cho pinLevel (Map root -> net); đổi wiring thì điện
    // áp mạch đã giải cũ hết hiệu lực (app.js tính lại ngay sau đó trong
    // applyBenchNetlist, qua applySolvedVoltages).
    this._netById = (this.wiring && this.wiring.nets)
      ? new Map(this.wiring.nets.map((n) => [n.id, n])) : null;
    this.netVoltage.clear();
    this._lcdNibble = null; // đổi wiring: bỏ nibble 4-bit đang chờ (nếu có)
    const w = this.wiring && this.wiring.lcd;
    if (w && w.e) this.prevE = this.pinLevel(w.e.port, w.e.bit);
    else if (!w) this.prevE = (this.portLatch[4] >> 1) & 1;
    else this.prevE = 0;
  }

  // Xung E của LCD: phát hiện cạnh lên của E, chốt lệnh/dữ liệu theo RS.
  // Có wiring: RS/E/D0–D7 đọc từ chân PIC đã nối dây (bất kỳ PORT nào).
  // Không wiring: giữ hành vi cũ (data PORTD, RS=RE0, E=RE1).
  // Wiring LCD chưa đủ dây: không chốt gì (LCD hiện "chưa nối đủ dây" ở UI).
  // Chế độ 4-bit (chỉ nối RS/E/D4–D7): mỗi cạnh lên của E chốt 1 nibble
  // trên D4–D7 (nibble cao trước); 2 nibble ghép thành 1 byte rồi mới
  // gửi lệnh/dữ liệu. Chuỗi khởi tạo 4-bit chuẩn của HD44780 (0x33,
  // 0x32, 0x28, 0x0C, 0x01, ...) cũng ghép đúng như vậy: (3,3)=0x33,
  // (3,2)=0x32, (2,8)=0x28 — các lệnh function-set 0x20–0x3F vốn đã
  // được LCD.command bỏ qua nên không ảnh hưởng DDRAM.
  lcdTick() {
    const w = this.wiring && this.wiring.lcd;
    // LCD mất nguồn (solver đã xác định VDD/VSS chưa đủ — xem
    // applySolvedVoltages): không chốt lệnh/dữ liệu, như HD44780 thật
    // không có nguồn. Đồng bộ prevE + bỏ nibble đang chờ để khỏi bắt
    // cạnh giả khi có nguồn trở lại. lcdPowered === undefined nghĩa là
    // solver chưa chạy (test lõi không có bench) — chạy như cũ.
    if (w && this.lcdPowered === false) {
      const bit0 = (pin) => (pin ? this.pinLevel(pin.port, pin.bit) : 0);
      this.prevE = bit0(w.e);
      this._lcdNibble = null;
      return;
    }
    let rs, e, data;
    if (w && w.complete) {
      const bit = (pin) => (pin ? this.pinLevel(pin.port, pin.bit) : 0);
      rs = bit(w.rs); e = bit(w.e);
      if (w.mode === '4bit') {
        const nib = (bit(w.d[4]) << 4) | (bit(w.d[5]) << 5) | (bit(w.d[6]) << 6) | (bit(w.d[7]) << 7);
        if (this.prevE === 0 && e === 1) {
          if (this._lcdNibble === null || this._lcdNibble === undefined) {
            this._lcdNibble = nib; // nibble cao (bit 4-7), chờ nibble thấp
          } else {
            const byte = this._lcdNibble | (nib >> 4);
            this._lcdNibble = null;
            if (rs) this.lcd.writeData(byte); else this.lcd.command(byte);
            if (this.onLcd) this.onLcd();
          }
        }
        this.prevE = e;
        return;
      }
      data = 0;
      for (let i = 0; i < 8; i++) data |= bit(w.d[i]) << i;
    } else if (w) {
      const bit = (pin) => (pin ? this.pinLevel(pin.port, pin.bit) : 0);
      this.prevE = bit(w.e); // đồng bộ để khỏi bắt cạnh giả khi nối lại dây
      this._lcdNibble = null; // đổi dây giữa chừng: bỏ nibble đang chờ
      return;
    } else {
      rs = this.portLatch[4] & 1;
      e = (this.portLatch[4] >> 1) & 1;
      data = this.portLatch[3];
    }
    if (this.prevE === 0 && e === 1) {
      if (rs) this.lcd.writeData(data); else this.lcd.command(data);
      if (this.onLcd) this.onLcd();
    }
    this.prevE = e;
  }

  // Board tác động từ ngoài: mức logic vào 1 chân (vd nút nhấn RC0=0 khi nhấn)
  setPinInput(portIdx, bit, level) {
    const old = (this.portInput[portIdx] >> bit) & 1;
    if (level) this.portInput[portIdx] |= (1 << bit);
    else this.portInput[portIdx] &= ~(1 << bit);
    if (portIdx === 1 && bit === 0 && old !== level) {
      // RB0/INT: cạnh theo INTEDG (OPTION bit6: 1=cạnh lên, 0=cạnh xuống)
      const rising = (this.sfr.OPTION >> 6) & 1;
      if ((rising && level === 1) || (!rising && level === 0)) this.sfr.INTCON |= 0x02;
    }
    if (portIdx === 1 && bit >= 4 && bit <= 7) {
      // RB4-RB7 đổi mức -> RBIF (ngắt PORTB)
      const cur = (this.portInput[1] >> 4) & 0xf;
      if (cur !== this.prevRB47) { this.sfr.INTCON |= 0x01; this.prevRB47 = cur; }
    }
    // Chân E của LCD đổi mức từ ngoài (vd nút nhấn / nguồn ngoài lái E,
    // không phải code ghi PORT): LCD chốt theo cạnh lên của E nên phải
    // gọi lcdTick khi E đổi — trước đây E chỉ được chốt khi code ghi
    // PORTx (writeSFR). lcdTick đọc E qua pinLevel nên thấy đúng mức mới.
    const w = this.wiring && this.wiring.lcd;
    if (w && w.e && w.e.port === portIdx && w.e.bit === bit) this.lcdTick();
    this.prevRB0 = level;
  }

  // Nạp sẵn dữ liệu EEPROM (mảng byte, tối đa 256). Dùng cho test và cho
  // code cần dữ liệu có sẵn (thay cho directive DE chưa hỗ trợ).
  loadEeprom(bytes) {
    this.eeprom.fill(0);
    const arr = bytes || [];
    for (let i = 0; i < arr.length && i < 256; i++) this.eeprom[i] = arr[i] & 0xff;
  }

  // Bàn phím ma trận: phím đang nhấn (nhấn giữ) của 1 bàn phím, key =
  // {row, col} (0..3) hoặc null (không nhấn phím nào). Chỉ ghi lại phím
  // đang nhấn; mức cột tính ngay lúc CPU đọc (xem pinLevel) nên không
  // cần cập nhật portInput ở đây.
  setKeypadPressed(id, key) {
    if (!key) { this.keypadPressed.delete(id); return; }
    const r = Number(key.row), c = Number(key.col);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r > 3 || c < 0 || c > 3) return;
    this.keypadPressed.set(id, { row: r, col: c });
  }

  setAnalog(channel, volts) { this.analogVolts[channel & 7] = Math.max(0, Math.min(5, volts)); }

  // Điện áp mạch đã giải tại 1 chân (đặt bởi applySolvedVoltages, từ
  // solver; chỉ cho net không chứa chân PIC output): pinLevel dùng
  // ngưỡng 2,5V, sau bước theo output cùng net và trước VCC/GND của
  // mapping (xem pinLevel). volts null/không phải số = xoá (net không
  // còn nguồn lái / net có output nên theo live).
  // KHÔNG đổi ngữ nghĩa finishAdc/setAnalog: finishAdc vẫn đọc
  // analogVolts[ch], setAnalog vẫn kẹp 0–5V.
  setNetVoltage(portIdx, bit, volts) {
    const k = portIdx + ':' + bit;
    if (volts === null || volts === undefined || !Number.isFinite(volts)) this.netVoltage.delete(k);
    else this.netVoltage.set(k, volts);
  }

  receiveChar(code) {
    if (!(this.sfr.RCSTA & 0x80)) return; // SPEN=0: UART tắt
    this.sfr.RCREG = code & 0xff;
    this.rxReady = true;
  }

  // Có ngắt nào đang chờ mà đã được phép không (không xét GIE — dùng cho
  // cả đánh thức SLEEP lẫn quyết định nhảy ISR).
  anyEnabledInterrupt() {
    const intcon = this.sfr.INTCON;
    if ((intcon & 0x04) && (intcon & 0x20)) return true; // TMR0IF & TMR0IE
    if ((intcon & 0x02) && (intcon & 0x10)) return true; // INTF & INTE
    if ((intcon & 0x01) && (intcon & 0x08)) return true; // RBIF & RBIE
    if (intcon & 0x40) { // PEIE
      const pir1 = this.readSFR('PIR1'), pie1 = this.sfr.PIE1;
      if ((pir1 & 0x40) && (pie1 & 0x40)) return true; // ADIF & ADIE
      if ((pir1 & 0x20) && (pie1 & 0x20)) return true; // RCIF & RCIE
      if ((pir1 & 0x10) && (pie1 & 0x10)) return true; // TXIF & TXIE
      if ((pir1 & 0x01) && (pie1 & 0x01)) return true; // TMR1IF & TMR1IE
      if ((pir1 & 0x02) && (pie1 & 0x02)) return true; // TMR2IF & TMR2IE
      if ((pir1 & 0x04) && (pie1 & 0x04)) return true; // CCP1IF & CCP1IE
      if ((pir1 & 0x08) && (pie1 & 0x08)) return true; // SSPIF & SSPIE
      if ((pir1 & 0x80) && (pie1 & 0x80)) return true; // PSPIF & PSPIE
      const pir2 = this.sfr.PIR2, pie2 = this.sfr.PIE2;
      if ((pir2 & 0x01) && (pie2 & 0x01)) return true; // CCP2IF & CCP2IE
      if ((pir2 & 0x08) && (pie2 & 0x08)) return true; // BCLIF & BCLIE
      if ((pir2 & 0x10) && (pie2 & 0x10)) return true; // EEIF & EEIE
      if ((pir2 & 0x40) && (pie2 & 0x40)) return true; // CMIF & CMIE
    }
    return false;
  }

  interruptPending() {
    return (this.sfr.INTCON & 0x80) && this.anyEnabledInterrupt(); // GIE=1
  }

  pushStack(v) { this.stack[this.sp] = v & 0x1fff; this.sp = (this.sp + 1) & 7; }
  popStack() { this.sp = (this.sp - 1) & 7; return this.stack[this.sp]; }

  setFlag(bit, v) { if (v) this.sfr.STATUS |= (1 << bit); else this.sfr.STATUS &= ~(1 << bit); }
  getFlag(bit) { return (this.sfr.STATUS >> bit) & 1; }

  // --- Ngoại vi chạy theo từng chu kỳ lệnh ---
  tickPeripherals() {
    // TMR0: clock nội (T0CS=0), prescaler theo OPTION_REG khi PSA=0
    const opt = this.sfr.OPTION;
    if (!((opt >> 5) & 1)) { // T0CS=0: clock nội
      const psa = (opt >> 3) & 1;
      const ps = opt & 7;
      if (psa) this.incTMR0();
      else {
        this.tmr0Prescale++;
        if (this.tmr0Prescale >= (1 << (ps + 1))) { this.tmr0Prescale = 0; this.incTMR0(); }
      }
    }
    // TMR1: chạy khi TMR1ON (bit0) và clock nội (TMR1CS=0). TMR1CS=1 là clock
    // ngoài ở chân RC0/T1CKI — không có nguồn clock ngoài trong mô phỏng nên
    // timer đứng yên (trước đây chạy cả khi TMR1CS=1, sai datasheet).
    if ((this.sfr.T1CON & 1) && !((this.sfr.T1CON >> 1) & 1)) {
      this.tmr1Prescale++;
      const ps = (this.sfr.T1CON >> 4) & 3;
      if (this.tmr1Prescale >= (1 << ps)) {
        this.tmr1Prescale = 0;
        const v = ((this.sfr.TMR1H << 8) | this.sfr.TMR1L) + 1;
        this.sfr.TMR1L = v & 0xff; this.sfr.TMR1H = (v >> 8) & 0xff;
        if (v >= 0x10000) this.sfr.PIR1 |= 0x01;
      }
    }
    // TMR2: prescaler + postscaler, so với PR2
    if (this.sfr.T2CON & 0x04) { // TMR2ON
      this.tmr2Prescale++;
      const ps = this.sfr.T2CON & 3;
      const rate = ps === 0 ? 1 : ps === 1 ? 4 : 16;
      if (this.tmr2Prescale >= rate) {
        this.tmr2Prescale = 0;
        this.sfr.TMR2++;
        if (this.sfr.TMR2 > this.sfr.PR2) {
          this.sfr.TMR2 = 0;
          this.tmr2Postscale++;
          const post = ((this.sfr.T2CON >> 3) & 0xf) + 1;
          if (this.tmr2Postscale >= post) { this.tmr2Postscale = 0; this.sfr.PIR1 |= 0x02; }
        }
      }
    }
    // ADC: đếm ngược rồi chốt kết quả
    if (this.adcCountdown > 0) {
      this.adcCountdown--;
      if (this.adcCountdown === 0) this.finishAdc();
    }
    // EEPROM: ghi đang chờ -> hết ~4ms thì chốt, WR=0, EEIF=1
    if (this.eeWriteCountdown > 0) {
      this.eeWriteCountdown--;
      if (this.eeWriteCountdown === 0) {
        this.eeprom[this.eeWriteAddr] = this.eeWriteData;
        this.sfr.EECON1 &= ~0x02; // WR=0
        this.sfr.PIR2 |= 0x10;    // EEIF=1
      }
    }
    // PWM (CCP1->RC2, CCP2->RC1): mode 1100, Timer2 đang chạy. Duty 10-bit =
    // CCPRxL:CCPxCON<5:4>, chu kỳ = 4*(PR2+1) đơn vị 1/4 TMR2. So sánh theo
    // TMR2*4 (bỏ qua pha 2-bit mịn — độ phân giải duty ~0.4%, đủ cho bài lab).
    // Timer2 tắt -> ra 0.
    if ((this.sfr.T2CON & 0x04) && (this.sfr.CCP1CON & 0x0f) === 0x0c) {
      const duty1 = (this.sfr.CCPR1L << 2) | ((this.sfr.CCP1CON >> 4) & 3);
      this.ccp1Pwm = (this.sfr.TMR2 * 4 < duty1) ? 1 : 0;
    } else this.ccp1Pwm = 0;
    if ((this.sfr.T2CON & 0x04) && (this.sfr.CCP2CON & 0x0f) === 0x0c) {
      const duty2 = (this.sfr.CCPR2L << 2) | ((this.sfr.CCP2CON >> 4) & 3);
      this.ccp2Pwm = (this.sfr.TMR2 * 4 < duty2) ? 1 : 0;
    } else this.ccp2Pwm = 0;
  }

  incTMR0() {
    this.sfr.TMR0 = (this.sfr.TMR0 + 1) & 0xff;
    if (this.sfr.TMR0 === 0) this.sfr.INTCON |= 0x04; // TMR0IF
  }

  finishAdc() {
    const ch = (this.sfr.ADCON0 >> 3) & 7; // CHS là bit 3-5 (DS30292D)
    const v = Math.round((this.analogVolts[ch] / 5) * 1023);
    const result = Math.max(0, Math.min(1023, v));
    if (this.sfr.ADCON1 & 0x80) { // ADFM=1: căn phải
      this.sfr.ADRESL = result & 0xff;
      this.sfr.ADRESH = (result >> 8) & 0x03;
    } else { // căn trái
      this.sfr.ADRESH = (result >> 2) & 0xff;
      this.sfr.ADRESL = (result & 3) << 6;
    }
    this.sfr.ADCON0 &= ~0x04; // GO=0 (bit 2)
    this.sfr.PIR1 |= 0x40;    // ADIF=1
  }

  // --- Thực thi 1 lệnh ---
  step() {
    // Mất nguồn hoặc MCLR thấp: chip giữ ở reset — PC về 0, không chạy
    // chu kỳ nào (kể cả khi đang SLEEP: reset ngoài thắng SLEEP).
    if (this.isHeldInReset()) { this.pc = 0; return { addr: 0, op: 0, skipped: false }; }
    // Không xung (clockHz = 0, chưa có thạch anh nối đúng strip OSC):
    // đóng băng — không chạy chu kỳ nào, PC giữ nguyên để gắn thạch anh
    // lại thì chạy tiếp đúng chỗ (xem app.js: tick lấy lại clockHz từ
    // thạch anh mỗi 50ms).
    if (!Number.isFinite(this.clockHz) || this.clockHz <= 0) return { addr: this.pc & 0x1fff, op: 0, skipped: false };
    if (this.sleeping) {
      // ADC với clock RC nội (ADCS=11) vẫn chạy trong SLEEP và có thể đánh thức
      // CPU khi xong (ADIF). Các clock Fosc/2/8/32 dừng theo Fosc nên ADC đứng.
      if (this.adcCountdown > 0 && ((this.sfr.ADCON0 >> 6) & 3) === 3) {
        this.adcCountdown--;
        if (this.adcCountdown === 0) this.finishAdc();
      }
      // SLEEP: dừng cho tới khi có ngắt được phép (kể cả ngắt ngoại vi khi
      // PEIE=1, và kể cả khi GIE=0 vẫn đánh thức — chỉ khác là GIE=0 thì
      // chạy tiếp lệnh sau SLEEP thay vì nhảy vào ISR).
      if (!this.anyEnabledInterrupt()) return { addr: this.pc, op: 0, skipped: false };
      this.sleeping = false;
      this.setFlag(ST_PD, 1);
    }
    if (this.halted) return { addr: this.pc, op: 0, skipped: false };
    const addr = this.pc & 0x1fff;
    const op = this.program[addr] & 0x3fff;
    this.pc = (addr + 1) & 0x1fff; // mặc định sang lệnh kế
    let cyc = 1; let skipped = false;
    const f = op & 0x7f, d = (op >> 7) & 1, b = (op >> 7) & 7;
    const k8 = op & 0xff, k11 = op & 0x7ff;
    const readF = () => this.readFile(f);
    const writeF = (v) => { if (d) this.writeFile(f, v); else this.w = v & 0xff; };
    const doSkip = () => {
      skipped = true;
      const nextOp = this.program[this.pc & 0x1fff] & 0x3fff;
      this.pc = (this.pc + 1) & 0x1fff;
      cyc += isTwoCycle(nextOp) ? 2 : 1;
    };
    const setZ = (v) => this.setFlag(ST_Z, (v & 0xff) === 0);

    if (op === 0x0000) { /* NOP */ }
    else if (op === 0x0008) { this.pc = this.popStack(); cyc = 2; }
    else if (op === 0x0009) { this.pc = this.popStack(); this.sfr.INTCON |= 0x80; cyc = 2; }
    else if (op === 0x0063) { this.sleeping = true; this.setFlag(ST_PD, 0); this.setFlag(ST_TO, 1); }
    else if (op === 0x0064) { this.setFlag(ST_TO, 1); this.setFlag(ST_PD, 1); /* CLRWDT */ }
    else if (op === 0x0100) { this.w = 0; this.setFlag(ST_Z, 1); }
    else if ((op & 0xff80) === 0x0080) { this.writeFile(f, this.w); }
    else if ((op & 0xff80) === 0x0180) { this.writeFile(f, 0); this.setFlag(ST_Z, 1); }
    else if ((op & 0x3f00) === 0x3000) { this.w = k8; }
    else if ((op & 0x3f00) === 0x3400) { this.w = k8; this.pc = this.popStack(); cyc = 2; }
    else if ((op & 0x3f00) === 0x3e00) { const r = this.w + k8; this.setFlag(ST_C, r > 0xff); this.setFlag(ST_DC, ((this.w & 0xf) + (k8 & 0xf)) > 0xf); this.w = r & 0xff; setZ(this.w); }
    else if ((op & 0x3f00) === 0x3c00) { const r = (k8 - this.w) & 0xff; this.setFlag(ST_C, k8 >= this.w); this.setFlag(ST_DC, (k8 & 0xf) >= (this.w & 0xf)); this.w = r; setZ(r); }
    else if ((op & 0x3f00) === 0x3900) { this.w &= k8; setZ(this.w); }
    else if ((op & 0x3f00) === 0x3800) { this.w |= k8; setZ(this.w); }
    else if ((op & 0x3f00) === 0x3a00) { this.w ^= k8; setZ(this.w); }
    else if ((op & 0x3800) === 0x2000) { this.pushStack(this.pc); this.pc = ((this.sfr.PCLATH & 0x18) << 8) | k11; cyc = 2; }
    else if ((op & 0x3800) === 0x2800) { this.pc = ((this.sfr.PCLATH & 0x18) << 8) | k11; cyc = 2; }
    else if ((op & 0x3c00) === 0x1000) { this.writeFile(f, readF() & ~(1 << b)); }
    else if ((op & 0x3c00) === 0x1400) { this.writeFile(f, readF() | (1 << b)); }
    else if ((op & 0x3c00) === 0x1800) { if (!((readF() >> b) & 1)) doSkip(); }
    else if ((op & 0x3c00) === 0x1c00) { if ((readF() >> b) & 1) doSkip(); }
    else {
      const top = (op >> 8) & 0x3f;
      switch (top) {
        case 0x07: { const r = this.w + readF(); this.setFlag(ST_C, r > 0xff); this.setFlag(ST_DC, ((this.w & 0xf) + (readF() & 0xf)) > 0xf); writeF(r); setZ(r); break; }
        case 0x05: { const r = this.w & readF(); writeF(r); setZ(r); break; }
        case 0x09: { const r = (~readF()) & 0xff; writeF(r); setZ(r); break; }
        case 0x03: { const r = (readF() - 1) & 0xff; writeF(r); setZ(r); break; }
        case 0x0b: { const r = (readF() - 1) & 0xff; writeF(r); if (r === 0) doSkip(); break; }
        case 0x0a: { const r = (readF() + 1) & 0xff; writeF(r); setZ(r); break; }
        case 0x0f: { const r = (readF() + 1) & 0xff; writeF(r); if (r === 0) doSkip(); break; }
        case 0x04: { const r = this.w | readF(); writeF(r); setZ(r); break; }
        case 0x08: { const r = readF(); writeF(r); setZ(r); break; }
        case 0x0d: { const v = readF(); const nc = (v >> 7) & 1; const r = ((v << 1) & 0xff) | this.getFlag(ST_C); writeF(r); this.setFlag(ST_C, nc); break; }
        case 0x0c: { const v = readF(); const nc = v & 1; const r = (v >> 1) | (this.getFlag(ST_C) << 7); writeF(r); this.setFlag(ST_C, nc); break; }
        case 0x02: { const v = readF(); const r = (v - this.w) & 0xff; this.setFlag(ST_C, v >= this.w); this.setFlag(ST_DC, (v & 0xf) >= (this.w & 0xf)); writeF(r); setZ(r); break; }
        case 0x0e: { const v = readF(); const r = ((v & 0x0f) << 4) | ((v >> 4) & 0x0f); writeF(r); break; }
        case 0x06: { const r = this.w ^ readF(); writeF(r); setZ(r); break; }
        default: { /* opcode lạ: coi như NOP */ break; }
      }
    }
    this.cycles += cyc;
    for (let i = 0; i < cyc; i++) this.tickPeripherals();
    // Ngắt: sau mỗi lệnh, nếu đủ điều kiện thì nhảy tới vector 0x04
    if (this.interruptPending()) {
      this.pushStack(this.pc);
      this.sfr.INTCON &= ~0x80; // GIE=0
      this.pc = 0x04;
      this.cycles += 2;
    }
    return { addr, op, skipped };
  }

  // Chạy n lệnh (dùng cho test + vòng lặp UI). KHÔNG dừng khi CPU ngủ:
  // step() tự xử lý SLEEP (ADC clock RC vẫn chạy, kiểm tra đánh thức) nên
  // phải step tiếp thì CPU mới tỉnh lại được.
  run(n) { for (let i = 0; i < n; i++) { if (this.halted) break; this.step(); } }

  // Đọc RAM bank 0 vùng GPR 0x20-0x7F (phục vụ panel giám sát)
  readRamBank0() {
    const out = [];
    for (let a = 0x20; a <= 0x7f; a++) out.push(this.ram[a]);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Intel HEX: nạp .hex (từ MPLAB XC8/mikroC...) và xuất .hex từ program memory
// ---------------------------------------------------------------------------
export function parseIntelHex(text) {
  const program = new Uint16Array(8192);
  const errors = [];
  let config = 0x3fff; let base = 0; let words = 0;
  const lines = String(text).split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li].trim();
    if (!line) continue;
    if (!line.startsWith(':')) { errors.push({ line: li + 1, message: 'Dòng HEX phải bắt đầu bằng :' }); continue; }
    const bytes = [];
    for (let i = 1; i + 1 < line.length; i += 2) bytes.push(parseInt(line.slice(i, i + 2), 16));
    if (bytes.length < 5) { errors.push({ line: li + 1, message: 'Dòng HEX quá ngắn' }); continue; }
    const len = bytes[0];
    const addr = (bytes[1] << 8) | bytes[2];
    const type = bytes[3];
    const data = bytes.slice(4, 4 + len);
    let sum = 0; for (const b of bytes) sum += b;
    if ((sum & 0xff) !== 0) { errors.push({ line: li + 1, message: 'Checksum HEX sai' }); continue; }
    if (type === 0x04) { base = ((data[0] << 8) | data[1]) << 16; continue; }
    if (type === 0x01) break;
    if (type !== 0x00) continue;
    const byteAddr = base + addr;
    for (let i = 0; i + 1 < data.length; i += 2) {
      const wordAddr = (byteAddr + i) / 2;
      const word = (data[i] | (data[i + 1] << 8)) & 0x3fff;
      if (wordAddr === 0x2007) { config = word; continue; }
      if (wordAddr >= 0 && wordAddr < 8192) { program[wordAddr] = word; words++; }
    }
  }
  return { program, config, errors, words };
}

export function exportHex(program, config = 0x3fff) {
  let last = 0;
  for (let i = 8191; i >= 0; i--) { if (program[i] !== 0) { last = i; break; } }
  const lines = [];
  const rec = (byteAddr, type, dataBytes) => {
    const bytes = [dataBytes.length, (byteAddr >> 8) & 0xff, byteAddr & 0xff, type, ...dataBytes];
    let sum = 0; for (const b of bytes) sum += b;
    bytes.push((-sum) & 0xff);
    return ':' + bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  };
  for (let w = 0; w <= last; w += 8) {
    const data = [];
    for (let j = 0; j < 8; j++) {
      const word = program[w + j] || 0;
      data.push(word & 0xff, (word >> 8) & 0xff);
    }
    lines.push(rec(w * 2, 0, data));
  }
  if (config !== 0x3fff) lines.push(rec(0x400e, 0, [config & 0xff, (config >> 8) & 0xff]));
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// ProgramRunner: điều khiển chạy/tạm dừng/breakpoint cho chương trình đã nạp.
// Dùng cho tab "Nạp viết code": editor hợp ngữ (assemble) hoặc file .hex.
// Không phụ thuộc DOM: app.js gọi tick() theo nhịp 50ms, bench.js gọi các
// phương thức qua bridge. Breakpoint lưu theo SỐ DÒNG của editor; địa chỉ
// suy ra từ lineToAddr của lần dịch gần nhất. Chạy tới breakpoint thì dừng
// TRƯỚC khi thực thi lệnh ở đó; "Chạy tiếp" bước qua lệnh đó rồi mới kiểm
// tra breakpoint tiếp (kẻo dừng lại ngay cùng 1 lệnh).
// ---------------------------------------------------------------------------
export class ProgramRunner {
  constructor(cpu) {
    this.cpu = cpu;
    this.state = 'idle';        // 'idle' | 'running' | 'paused'
    this.pauseReason = null;    // 'breakpoint' | 'step' | 'user' | 'sleep'
    this.hasProgram = false;
    this.hexMode = false;
    this.lineToAddr = new Map();
    this.addrToLine = new Map();
    this.breakpointLines = new Set();
    this.justResumed = false;
  }

  get breakpointAddrs() {
    const out = new Set();
    for (const l of this.breakpointLines) {
      const a = this.lineToAddr.get(l);
      if (a !== undefined) out.add(a);
    }
    return out;
  }

  loadAsm(source) {
    const r = assemble(source);
    if (r.errors.length) return { ok: false, errors: r.errors };
    this.cpu.loadProgram(r.program);
    this.lineToAddr = r.lineToAddr;
    this.addrToLine = r.addrToLine;
    this.hexMode = false;
    this.hasProgram = true;
    this.state = 'idle';
    this.pauseReason = null;
    this.justResumed = false;
    // Bỏ breakpoint ở dòng không còn dịch ra lệnh sau khi dịch lại.
    this.breakpointLines = new Set([...this.breakpointLines].filter((l) => this.lineToAddr.has(l)));
    return { ok: true, lineToAddr: r.lineToAddr, addrToLine: r.addrToLine };
  }

  loadHex(text) {
    const r = parseIntelHex(text);
    if (r.errors.length) return { ok: false, errors: r.errors };
    this.cpu.loadProgram(r.program, r.config);
    this.lineToAddr = new Map();
    this.addrToLine = new Map();
    this.hexMode = true;
    this.hasProgram = true;
    this.state = 'idle';
    this.pauseReason = null;
    this.justResumed = false;
    this.breakpointLines.clear();
    return { ok: true, words: r.words };
  }

  // Chỉ giữ các dòng còn dịch ra lệnh (theo lần dịch gần nhất); trả về
  // danh sách dòng breakpoint còn hiệu lực, đã sắp xếp.
  setBreakpointLines(lines) {
    this.breakpointLines = new Set([...lines].filter((l) => this.lineToAddr.has(l)));
    return [...this.breakpointLines].sort((a, b) => a - b);
  }

  run() {
    if (!this.hasProgram) return { ok: false, error: 'Chưa nạp chương trình.' };
    if (this.cpu.sleeping) {
      this.cpu.step(); // kiểm tra đánh thức: ngắt đang chờ sẽ đánh thức CPU
      if (this.cpu.sleeping) return { ok: false, error: 'CPU đang SLEEP — không chạy được.' };
    }
    if (this.state === 'paused' && this.pauseReason === 'breakpoint') this.justResumed = true;
    this.state = 'running';
    this.pauseReason = null;
    return { ok: true };
  }

  pause() {
    if (this.state === 'running') { this.state = 'paused'; this.pauseReason = 'user'; }
    return this.getStatus();
  }

  // Bước 1 DÒNG nguồn (không phải 1 lệnh máy): chạy cho tới khi dòng
  // nguồn (addrToLine) đổi. Lý do: 1 dòng C thường dịch ra nhiều lệnh
  // máy (vd `kq = a + b;` là nạp a, nạp b, cộng, cất), và vòng lặp trên
  // 1 dòng như `while (1) {}` chỉ là 1 lệnh GOTO nhảy vào chính nó —
  // bước 1 lệnh máy thì PC không đổi, dòng vẫn 55 mãi, bấm hoài không
  // qua được (Lab 5 "Chạy từng lệnh" kẹt ở dòng 55, Điệp báo 27/11).
  // - startLine null (vd nạp .hex, không có bảng dòng) hoặc CPU không
  //   tiến được (không xung / SLEEP / halt / giữ reset): bước 1 lệnh
  //   máy như cũ.
  // - Lệnh đầu tiên luôn chạy: breakpoint chỉ kiểm tra trên PC mà lệnh
  //   vừa nhảy TỚI (pcAfter), không kiểm tra PC lúc bắt đầu — kẻo đang
  //   dừng ở breakpoint mà bấm bước thì kẹt tại chỗ (giống justResumed
  //   của tick()). Từ lệnh thứ 2 trở đi, chạm breakpoint thì dừng TRƯỚC
  //   lệnh đó (pauseReason = 'breakpoint', như tick()).
  // - Trần 2.000.000 lệnh: hết trần mà dòng chưa đổi thì dừng luôn ở
  //   dòng hiện tại (chương trình đang lặp trên 1 dòng, vd while(1) hay
  //   vòng trễ dài) — không treo trình duyệt. Vòng trễ __delay_ms/us
  //   sinh code với cùng line của lệnh gọi (emitDelay) nên bước qua
  //   delay sẽ chạy hết vòng trễ rồi dừng ở dòng kế.
  // - Dừng khi dòng đổi, CPU ngủ/halt, hoặc chạm breakpoint. Không đổi
  //   hành vi nút "Nạp & chạy" / tick() / breakpoint.
  stepOnce() {
    if (!this.hasProgram) return { ok: false, error: 'Chưa nạp chương trình.' };
    if (this.state === 'running') return { ok: false, error: 'Đang chạy — bấm Dừng trước.' };
    const startLine = this.addrToLine.get(this.cpu.pc & 0x1fff);
    // CPU không tiến được thì cpu.step() cũng không đổi PC (không xung
    // thì đóng băng, SLEEP thì chờ ngắt, giữ reset thì PC về 0) — bước
    // 1 lệnh như cũ, không lặp vô ích tới trần.
    const stuck = this.cpu.sleeping || this.cpu.halted || this.cpu.isHeldInReset()
      || !Number.isFinite(this.cpu.clockHz) || this.cpu.clockHz <= 0;
    if (startLine === undefined || stuck) {
      this.cpu.step();
      this.state = 'paused';
      this.pauseReason = 'step';
      return { ok: true, ...this.getStatus() };
    }
    const bps = this.breakpointAddrs;
    let n = 0;
    const MAX_STEP_INSTRS = 2000000;
    let hitBreakpoint = false;
    while (n < MAX_STEP_INSTRS) {
      const pcBefore = this.cpu.pc & 0x1fff;
      this.cpu.step();
      n++;
      if (this.cpu.sleeping || this.cpu.halted) break;
      const pcAfter = this.cpu.pc & 0x1fff;
      // Chạm breakpoint thì dừng TRƯỚC lệnh ở đó (như tick()). Kiểm tra
      // ngay sau mỗi lệnh, TRƯỚC khi xét đổi dòng — kẻo PC vừa tới dòng
      // có breakpoint thì vòng lặp break vì "đổi dòng" mà báo 'step',
      // lần bước sau lại chạy qua lệnh breakpoint (lệnh đầu luôn chạy).
      // Chỉ tính khi PC vừa TỚI địa chỉ breakpoint từ 1 địa chỉ khác
      // (pcAfter !== pcBefore): lệnh tự nhảy vào chính nó (GOTO $) mà
      // đặt breakpoint thì PC không đổi, không phải là "tới" breakpoint.
      if (pcAfter !== pcBefore && bps.has(pcAfter)) { hitBreakpoint = true; break; }
      // Dòng nguồn đổi thì dừng (PC đang ở lệnh đầu của dòng mới, chưa
      // chạy). Địa chỉ không có dòng (vd nhãn vòng lặp) thì chạy tiếp.
      const line = this.addrToLine.get(pcAfter);
      if (line !== undefined && line !== startLine) break;
    }
    this.state = 'paused';
    this.pauseReason = hitBreakpoint ? 'breakpoint' : 'step';
    return { ok: true, ...this.getStatus() };
  }

  // Step theo đợt nhỏ (ngân sách tính theo chu kỳ lệnh, như vòng chạy cũ):
  // kiểm tra PC trước mỗi lệnh, chạm breakpoint thì dừng.
  tick(budget = 50000) {
    if (this.state !== 'running') return this.getStatus();
    // Không xung (clockHz = 0, thạch anh vừa bị gỡ): không chạy chu kỳ nào.
    if (!Number.isFinite(this.cpu.clockHz) || this.cpu.clockHz <= 0) return this.getStatus();
    // Chip giữ reset (mất nguồn / MCLR thấp): PC về 0, không chạy chu kỳ nào.
    if (this.cpu.isHeldInReset()) { this.cpu.pc = 0; return this.getStatus(); }
    let b = budget;
    if (this.justResumed) {
      if (!this.cpu.sleeping && !this.cpu.halted) {
        const c0 = this.cpu.cycles; this.cpu.step(); b -= Math.max(1, this.cpu.cycles - c0);
      }
      this.justResumed = false;
    }
    const bps = this.breakpointAddrs;
    while (b > 0 && !this.cpu.sleeping && !this.cpu.halted) {
      if (bps.has(this.cpu.pc & 0x1fff)) {
        this.state = 'paused'; this.pauseReason = 'breakpoint';
        return this.getStatus();
      }
      const c0 = this.cpu.cycles; this.cpu.step(); b -= Math.max(1, this.cpu.cycles - c0);
    }
    if (this.cpu.sleeping) { this.state = 'paused'; this.pauseReason = 'sleep'; }
    return this.getStatus();
  }

  getStatus() {
    const pc = this.cpu.pc & 0x1fff;
    return {
      state: this.state,
      pauseReason: this.pauseReason,
      pc,
      line: this.addrToLine.get(pc) ?? null,
      hasProgram: this.hasProgram,
      hexMode: this.hexMode,
      sleeping: this.cpu.sleeping,
      breakpointLines: [...this.breakpointLines].sort((a, b) => a - b),
    };
  }
}

// --- Trạng thái CPU cho panel "Thanh ghi" (tab Nạp viết code) ---
// Chỉ đọc từ CPU thật (readSFR/thuộc tính); không bịa số. runner null
// thì hasProgram=false, state='idle'. Trả:
// { w, status, statusFlags:{C,DC,Z,PD,TO,RP0,RP1,IRP}, pcl, pc, fsr,
//   pclath, ports:{A:{port,tris,bits},B,C,D,E}, tmr0, optionReg,
//   tmr0Prescaler, intcon,
//   intconFlags:{GIE,PEIE,TMR0IE,INTE,RBIE,TMR0IF,INTF,RBIF},
//   cycles, simTimeUs, stackDepth, state, sleeping, clockHz, hasProgram }
// state: 'idle' (đã nạp, chưa chạy) | 'running' | 'paused' | 'sleep'
// (lệnh SLEEP) | 'no-crystal' (đã nạp mà không có xung thạch anh) |
// 'reset' (chip đang giữ reset: mất nguồn hoặc MCLR thấp). Số lệnh đã
// thực thi KHÔNG có trong CPU (chỉ có cycles) nên không trả trường đó.
export function cpuStateSnapshot(cpu, runner) {
  const status = cpu.readSFR('STATUS');
  const ports = {};
  for (let i = 0; i < PORT_NAMES.length; i++) {
    const letter = PORT_NAMES[i].slice(4);
    ports[letter] = {
      port: cpu.readSFR(PORT_NAMES[i]),
      tris: cpu.readSFR('TRIS' + letter),
      bits: PORT_BITS[i],
    };
  }
  const option = cpu.readSFR('OPTION_REG');
  const intcon = cpu.readSFR('INTCON');
  const runSt = runner ? runner.getStatus() : null;
  const hasProgram = !!(runSt && runSt.hasProgram);
  let state = 'idle';
  if (cpu.sleeping) state = 'sleep';
  else if (cpu.isHeldInReset()) state = 'reset';
  else if (hasProgram && (!Number.isFinite(cpu.clockHz) || cpu.clockHz <= 0)) state = 'no-crystal';
  else if (runSt) state = runSt.state;
  return {
    w: cpu.w & 0xff,
    status,
    statusFlags: {
      C: !!(status & 0x01), DC: !!(status & 0x02), Z: !!(status & 0x04),
      PD: !!(status & 0x08), TO: !!(status & 0x10), RP0: !!(status & 0x20),
      RP1: !!(status & 0x40), IRP: !!(status & 0x80),
    },
    pcl: cpu.readSFR('PCL'),
    pc: cpu.pc & 0x1fff,
    fsr: cpu.readSFR('FSR'),
    pclath: cpu.readSFR('PCLATH'),
    ports,
    tmr0: cpu.readSFR('TMR0'),
    optionReg: option,
    tmr0Prescaler: tmr0PrescalerText(option),
    intcon,
    intconFlags: {
      GIE: !!(intcon & 0x80), PEIE: !!(intcon & 0x40), TMR0IE: !!(intcon & 0x20),
      INTE: !!(intcon & 0x10), RBIE: !!(intcon & 0x08), TMR0IF: !!(intcon & 0x04),
      INTF: !!(intcon & 0x02), RBIF: !!(intcon & 0x01),
    },
    cycles: cpu.cycles,
    simTimeUs: cpu.simTimeUs,
    stackDepth: cpu.sp,
    state,
    sleeping: cpu.sleeping,
    clockHz: cpu.clockHz,
    hasProgram,
  };
}

// OPTION_REG: PSA (bit 3) = 1 thì prescaler gán cho WDT (TMR0 chạy 1:1),
// = 0 thì gán cho TMR0 với tỉ lệ theo PS2:PS0 (bit 0-2): 000=1:2, ...,
// 111=1:256 (theo datasheet PIC16F877A).
function tmr0PrescalerText(option) {
  if ((option & 0x08) !== 0) return '1:1 (gán cho WDT)';
  return '1:' + (2 << (option & 0x07));
}

export function createCPU() { return new PIC16F877A(); }

// Áp trạng thái nguồn của chip từ kết quả solveCircuit (Issue 8): chip
// chỉ chạy khi có nguồn (picPowered) và MCLR không thấp (mclrLow).
// solved null hoặc !ok thì không đổi gì (giữ trạng thái hiện tại).
// Trả false khi không áp được.
export function applyPowerState(cpu, solved) {
  if (!cpu || !solved || !solved.ok) return false;
  cpu.powered = solved.picPowered === true;
  cpu.supplyVolts = typeof solved.picSupplyVolts === 'number' ? solved.picSupplyVolts : null;
  cpu.mclrLow = solved.mclrLow === true;
  return true;
}

// Áp điện áp mạch đã giải vào CPU (ADC + mức chân input) — 1 chỗ duy
// nhất, dùng chung cho app.js (applyBenchNetlist) và test Node.
// - solved: kết quả solveCircuit(state, cpu, ...) ({nodeVoltage, nets});
//   null hoặc !solved.ok thì suy từ mapping (VCC/GND/chân output/wiper).
// - opts: { potVolts: {POT0: volts...} (điện áp wiper hiện tại),
//         vccVolts: điện áp rail VCC (mặc định 5) }.
// Mỗi kênh AN: solver là chuẩn khi có số (VCC -> ~vccVolts, GND -> 0,
// chân output -> mức*5V, chiết áp/cầu phân áp -> giá trị đã giải —
// solver mô hình điện trở đúng thành nhánh, còn netlist nối strip qua
// điện trở như dây nên net của điểm giữa cầu phân áp chứa cả VCC lẫn
// GND trong mapping, không được lấy VCC/GND của mapping làm điện áp);
// không nguồn nào lái (net floating / chân chưa nối) -> setAnalog(ch, 0)
// để ADC không đọc giá trị cũ còn sót (stale pot value).
// Mức logic chân input (netVoltage): chỉ snapshot net KHÔNG chứa chân
// PIC output — net có output thì pinLevel theo live (followOutputInNet)
// nên snapshot sẽ stale khi output đổi mức. Net mềm (chiết áp / cầu
// phân áp / điện trở kéo) thì snapshot để pinLevel ngưỡng hoá ~2,5V;
// net không có nguồn lái -> xoá netVoltage (rơi về portInput).
// Hạn chế đã biết: code đổi TRIS của 1 chân từ output sang input lúc
// chạy thì netVoltage của net đó vẫn là snapshot cũ (đã xoá lúc còn là
// output); đổi dây / nhấn nút (sync lại bench) thì tính lại đúng.
export function applySolvedVoltages(cpu, mapping, solved, opts = {}) {
  const potVolts = opts.potVolts || {};
  const vccVolts = Number.isFinite(opts.vccVolts) ? opts.vccVolts : 5;
  // Trạng thái nguồn của chip theo mạch đã giải (Issue 8): mất nguồn /
  // MCLR thấp thì CPU giữ reset, chân output không lái net (xem
  // applyPowerState + followOutputInNet + netVolts dưới).
  applyPowerState(cpu, solved);
  const netMembersOf = (term) => {
    if (!mapping || !mapping.netOf || !mapping.nets) return [];
    const root = mapping.netOf.get(term);
    if (root === undefined) return [];
    const net = mapping.nets.find((n) => n.id === root);
    return net ? net.members : [];
  };
  // Net có chân PIC nào đang là output không (kể cả chính chân đang xét
  // và kể cả nối qua điện trở — mapping nối strip qua điện trở như dây
  // nên vẫn thấy).
  const netHasOutput = (members) => members.some((m) => {
    if (!m.startsWith('PIC.')) return false;
    const pin = parsePicPinId(m.slice(4));
    return pin && cpu.pinDirection(pin.port, pin.bit) === 'out';
  });
  // Điện áp của net chứa 1 chân PIC: solver trước (số là chuẩn), mapping
  // sau (chỉ khi không có solver; gần đúng vì không phân biệt được net
  // nối qua điện trở với nối bằng dây).
  const netVolts = (pinId, members) => {
    if (solved && solved.ok && solved.nets && solved.nodeVoltage) {
      const node = solved.nets.nodeOfPicPin(pinId);
      if (node) {
        const v = solved.nodeVoltage.get(node);
        if (typeof v === 'number') return v;
      }
    }
    if (members.includes('VCC')) return vccVolts;
    if (members.includes('GND')) return 0;
    for (const m of members) {
      if (!m.startsWith('PIC.')) continue;
      const pin = parsePicPinId(m.slice(4));
      if (!pin) continue;
      if (cpu.pinDirection(pin.port, pin.bit) === 'out') {
        // Chip mất nguồn thì chân output không lái net (kể cả khi solver
        // không có số cho net này); mức cao theo điện áp nguồn của chip,
        // không cứng 5V (PSU 3.3V -> chân ra 3.3V).
        if (!cpu.powered) continue;
        const vOut = Number.isFinite(cpu.supplyVolts) ? cpu.supplyVolts : 5;
        return cpu.pinLevel(pin.port, pin.bit) ? vOut : 0;
      }
    }
    for (const m of members) {
      if (!m.endsWith('.W')) continue;
      const potId = m.slice(0, -2);
      if (potId in potVolts) return potVolts[potId];
    }
    return null;
  };
  // Kênh AN: đặt (và xoá) đủ 8 kênh mỗi lần gọi.
  for (const pin of ANALOG_PINS) {
    const members = netMembersOf('PIC.' + pin.id);
    const volts = netVolts(pin.id, members);
    cpu.setAnalog(pin.analog, volts === null ? 0 : volts);
  }
  // Mọi chân I/O: chỉ snapshot net không có output; net có output thì
  // xoá để pinLevel theo live.
  for (let port = 0; port < PORT_BITS.length; port++) {
    for (let bit = 0; bit < PORT_BITS[port]; bit++) {
      const id = PORT_PREFIX[port] + bit;
      const members = netMembersOf('PIC.' + id);
      if (netHasOutput(members)) cpu.setNetVoltage(port, bit, null);
      else cpu.setNetVoltage(port, bit, netVolts(id, members));
    }
  }
  // Nguồn LCD (như thật): từ solver (lcdPowered Map — VDD ≥ 2V và
  // VSS ~0V). Chỉ đặt khi solver đã tính cho đúng LCD này; không thì
  // giữ nguyên (undefined = legacy, lcdTick chạy như cũ). lcdTick
  // chặn khi false; DDRAM được giữ để có nguồn lại thì chữ cũ hiện
  // ngay (không cần nạp lại code).
  const lcdId = mapping && mapping.lcd ? mapping.lcd.id : null;
  if (lcdId && solved && solved.lcdPowered && solved.lcdPowered.has(lcdId)) {
    cpu.lcdPowered = !!solved.lcdPowered.get(lcdId);
  }
  return true;
}

// Đổi thời gian thực đã trôi qua (ms) ra số chu kỳ lệnh mô phỏng tương ứng.
// PIC chạy 4 chu kỳ dao động cho 1 chu kỳ lệnh, nên ở clockHz thì
// 1ms = clockHz/4000 chu kỳ lệnh (ở 4MHz là 1000 chu kỳ/ms).
// Chặn trên để tránh chạy bù vô hạn khi tab bị ẩn đi lâu rồi quay lại.
export function cyclesForElapsedMs(elapsedMs, clockHz = 4000000, maxCycles = 500000) {
  return Math.min(Math.max(0, Math.round((elapsedMs * clockHz) / 4000)), maxCycles);
}

// Tiện cho debug trong console trình duyệt (không ảnh hưởng Node test)
if (typeof globalThis !== 'undefined') {
  globalThis.PIC16 = { assemble, disassemble, parseIntelHex, exportHex, createCPU, PIC16F877A, ProgramRunner, LCD, REGISTERS, applySolvedVoltages, applyPowerState, parsePicPinId, ANALOG_PINS };
}


