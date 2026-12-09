// c-codegen.js — CODEGEN cho trình biên dịch C (tập con XC8) của PIC16F877A.
//
// Nhận AST từ parseC() trong public/c-frontend.js, sinh HỢP NGỮ mà
// assemble() trong public/pic16.js ăn được. Subagent compileC sẽ nối:
//   parseC(source) -> generateC(ast, xtalFreq) -> assemble(asm)
//
// Cách dùng:
//   import { generateC } from './c-codegen.js';
//   const { asm, asmLineToCLine, errors } = generateC(ast, xtalFreq);
//   // errors = []  -> asm dùng được (assemble 0 lỗi), asmLineToCLine là
//   //                Map: số dòng HỢP NGỮ -> số dòng C gốc.
//   // errors != [] -> asm = '' (không sinh program sai), errors[i] =
//   //                {line, message} với line là dòng C gốc.
//
// ---------------------------------------------------------------------------
// KIẾN TRÚC (đọc kỹ trước khi sửa file này):
//
// Kiểu dữ liệu: int / unsigned int = 16-bit, little-endian (byte thấp ở địa
//   chỉ thấp, byte cao ở địa chỉ+1). char / unsigned char = 8-bit. Mọi phép
//   số học hai ngôi đều tính ở 16-bit (theo luật thăng cấp số nguyên của C:
//   char thăng lên int), rồi cắt theo nơi dùng; chỉ riêng '/', '%' và '>>'
//   là BẮT BUỘC tính đủ 16-bit kể cả khi nơi dùng chỉ cần 8-bit (vì byte
//   thấp của thương/số dư/dịch phải phụ thuộc byte cao của toán hạng).
//   So sánh có dấu (int/char) thì lật bit dấu của byte cao rồi so không dấu.
//   Toán tử && || ! và ?: ngắn mạch đúng ngữ nghĩa C (chỉ tính vế cần).
//
// Cấp phát (địa chỉ CỐ ĐỊNH, CBLOCK, không có stack phần mềm):
//   - Biến tạm cho biểu thức: pool __C_T0..__C_T47 ở bank 0 (0x20-0x4F),
//     cấp phát theo ngăn xếp lúc biên dịch biểu thức (allocTemp/freeTemp),
//     giải phóng ngay sau khi dùng xong. Mọi genExpr() trả về 1 biến tạm
//     đúng bằng độ rộng yêu cầu (want), bên gọi phải freeTemp() sau khi dùng.
//     Code chạy trong ngữ cảnh ngắt (ISR + hàm nó gọi) dùng pool RIÊNG
//     __C_I0..__C_I15 ở cuối bank 3 (0x1E0-0x1EF, 16 byte) để không đè
//     biến tạm của code thường đang dở dang lúc ngắt ập tới (xem mục Ngắt).
//   - Slot trợ giúp runtime ở bank 0 (0x50-0x64): __C_MA/__C_MB/__C_MR/
//     __C_MC (nhân), __C_DA/__C_DB/__C_DQ/__C_DR/__C_DC (chia), __C_SH
//     (đếm dịch), __C_SG (cờ dấu cho chia có dấu), __C_D0/__C_D1/__C_D2
//     (đếm delay); bộ 32-bit ở 0x65-0x74 (__C_EA/__C_EB/__C_ER/__C_EQ);
//     4 slot lưu ngữ cảnh ngắt ở 0x75-0x78 (__C_ISW/__C_ISS/__C_ISP/
//     __C_ISF: W/STATUS/PCLATH/FSR).
//   - Biến người dùng (toàn cục + cục bộ + tham số + trả về) bắt đầu ở
//     bank 1 (0xA0-0xEF), rồi bank 2 (0x110-0x16F), bank 3 (0x190-0x1DF);
//     cuối bank 3 (0x1E0-0x1EF) dành cho pool tạm của ngắt, không cấp
//     cho biến người dùng.
//     Biến 16-bit và mảng KHÔNG BAO GIỜ cắt qua ranh giới bank (hết chỗ thì
//     nhảy sang bank sau). Hết RAM -> lỗi "tràn bộ nhớ RAM".
//   - Tham số hàm: slot __P_<tên hàm>_<i> (riêng từng hàm). Giá trị trả:
//     slot __R_<tên hàm> (+ W = byte thấp). Biến cục bộ: slot
//     __L_<tên hàm>_<số thứ tự khai báo> (mỗi khai báo 1 slot riêng, kể cả
//     khi trùng tên ở khối lồng nhau). Không đệ quy nên slot cố định là an
//     toàn; đệ quy bị phát hiện qua đồ thị gọi hàm và báo lỗi.
//
// Bank: codegen THEO DÕI bank hiện tại (curBank). Trước mỗi lần truy cập
//   file/SFR ở bank khác thì chèn BANKSEL <tên symbol> (assembler tự sinh
//   2 lệnh BCF/BSF STATUS,RP0/RP1) rồi cập nhật curBank. Chỉ chèn khi bank
//   đổi. QUY ƯỚC BANK SAU CALL: sau mỗi CALL và ở đầu mỗi hàm/nhãn nhảy,
//   bank được coi là KHÔNG BIẾT (curBank = -1) nên lần truy cập tiếp theo
//   luôn BANKSEL lại — an toàn tuyệt đối, chỉ tốn thêm vài lệnh. Các thanh
//   ghi ở mọi bank (STATUS, PCL, FSR, PCLATH, INTCON, INDF) và vùng RAM
//   chung 0x70-0x7F thì không cần BANKSEL.
//   NGUYÊN TẮC AN TOÀN VỚI LỆNH NHẢY CÓ ĐIỀU KIỆN: không bao giờ để BANKSEL
//   (2 từ lệnh) đứng ngay sau 1 lệnh skip (BTFSC/BTFSS/DECFSZ/INCFSZ) —
//   lệnh skip chỉ bỏ qua ĐÚNG 1 từ lệnh, sẽ bỏ qua nửa đầu của BANKSEL và
//   làm lệch RP0/RP1. Vì vậy mọi ensureBank() đều được gọi TRƯỚC khi phát
//   lệnh skip, hoặc sau 1 nhãn/GOTO. Các vòng lặp delay và hàm trợ giúp
//   dùng nhãn keepBank (không reset curBank) vì chu kỳ của chúng được tính
//   chính xác và mọi slot đều ở bank 0.
//
// Hàm: ghi tham số vào slot __P_..., CALL nhãn __C_FN_<tên>, lấy giá trị
//   trả từ slot __R_... Hàm kết thúc bằng RETURN (nhãn __C_FN_<tên>_RET).
//   Chương trình: ORG 0; GOTO __C_START; __C_START khởi tạo biến toàn cục
//   rồi CALL __C_FN_MAIN; sau main là __C_HALT: GOTO __C_HALT để CPU
//   không chạy lạc. Có ISR thì chèn thêm vector: ORG 4; GOTO __C_FN_isr
//   (giữa GOTO __C_START và nhãn __C_START); không có ISR thì vùng
//   0x01-0x04 giữ 0 như trước.
//
// Ngắt (__interrupt, đợt 5): PIC16 chỉ có 1 vector 0x04 nên chỉ được 1
//   ISR, phải trả void và không tham số (frontend kiểm tra). CPU khi ngắt
//   chỉ push PC + clear GIE rồi nhảy 0x04 (pic16.js step(), giống phần
//   cứng thật) — KHÔNG lưu ngữ cảnh — nên prologue của ISR tự lưu W,
//   STATUS, PCLATH, FSR vào 4 slot chung 0x75-0x78 rồi epilogue khôi
//   phục ngược lại và kết bằng RETFIE (pop PC + set GIE). ISR và hàm nó
//   gọi dùng pool tạm riêng __C_I0..15 (xem trên). GIỚI HẠN (giống XC8,
//   chưa nhân đôi hàm/thư viện cho 2 ngữ cảnh): (a) hàm vừa được gọi từ
//   ISR vừa từ code thường -> lỗi biên dịch rõ (phải tách thành 2 hàm);
//   (b) hàm trợ giúp dùng slot cố định chung (__C_MA... nhân/chia,
//   __C_D0... delay) — ISR mà nhân/chia/delay trong lúc code thường đang
//   dở phép nhân/chia/delay thì phép của code thường bị sai (cùng cảnh báo
//   như hàm thư viện không tái nhập của XC8); giữ thân ISR ngắn, chỉ
//   xoá cờ + đếm + bật/tắt chân thì an toàn tuyệt đối.
//
// Nhân/chia/modulo 16-bit: PIC không có lệnh nhân/chia nên dùng hàm trợ
//   giúp __C_MUL16 (cộng-dịch 16 vòng) và __C_DIV16 (trừ-dịch không dấu
//   16 vòng, chia cho 0 trả thương 0, dư = số bị chia). Chia có dấu thì
//   lấy trị tuyệt đối, chia không dấu, rồi đổi dấu kết quả theo quy tắc C
//   (thương âm khi 2 dấu khác nhau, số dư cùng dấu với số bị chia).
//
// __delay_ms/__delay_us: CHỈ nhận hằng số. Vòng lặp đếm 16-bit (D1:D0) +
//   vòng ngoài (D2), công thức chu kỳ CHÍNH XÁC (đếm từng lệnh, xem
//   emitDelay): tổng = R*(3*lo + 776*hi + 11) + 2 chu kỳ lệnh, với R là
//   số lần lặp ngoài, hi/lo là 2 byte của bộ đếm trong. Ở 4MHz, 1 chu kỳ
//   lệnh = 1us nên __delay_ms(m) cần m*1000 chu kỳ. Sai số sau khi giải
//   (R,hi,lo) tối ưu thường < 5 chu kỳ (< 0,01% với delay ms). LƯU Ý:
//   hệ số 776 (không phải 774) là vì lệnh skip (DECFSZ/BTFSC) trong
//   simulator này tốn 3 chu kỳ khi lệnh bị skip là GOTO 2 chu kỳ.
//   ĐO DELAY PHẢI ĐO BẰNG cpu.cycles (hiệu 2 cạnh), KHÔNG đếm số lần
//   step(): GOTO/CALL tốn 2 chu kỳ nhưng chỉ 1 step nên đếm step ra
//   ~2/3 số chu kỳ thật (vd __delay_ms(250)@20MHz: 831207 step nhưng
//   1250020 chu kỳ — đã từng nhầm là delay ngắn 1,5 lần).
//
// Giới hạn (xem thêm ở cuối báo cáo codegen):
//   - Con trỏ 1 cấp ĐÃ hỗ trợ: biến/tham số/trả về kiểu con trỏ, *p, &x,
//     p[i], p+n, p-n, p-q, p++/p--, p+=n, so sánh con trỏ, mảng decay
//     thành con trỏ khi truyền vào hàm. CHƯA hỗ trợ: con trỏ nhiều cấp
//     (**p), p->x, (*p).x, mảng con trỏ (char *a[3]).
//   - Con trỏ trỏ vào thanh ghi SFR (vd &PORTB) thì *p KHÔNG chạy được:
//     readIndirect/writeIndirect trong pic16.js trả 0 / bỏ qua ghi khi
//     địa chỉ < 0x20 (vùng SFR). Con trỏ chỉ dùng được với RAM (GPR).
//   - CHƯA hỗ trợ số thực (frontend đã chặn), struct/enum/typedef.
//   - Đệ quy (trực tiếp/gián tiếp): báo lỗi, không sinh code.
//   - Program tối đa 8192 từ lệnh (bộ nhớ chương trình PIC16F877A):
//     assembler tự chèn PAGESEL trước CALL/GOTO qua trang 2048 từ
//     (pic16.js autoPageSel) nên codegen không cần lo PCLATH.
//   - Tên biến/hàm của người dùng không được trùng nhau khi bỏ hoa/thường
//     (assembler không phân biệt hoa/thường) và không được trùng tên hệ
//     thống (thanh ghi, lệnh, __C_*).
// ---------------------------------------------------------------------------

import { REGISTERS, FIELD_NAMES } from './pic16.js?v=20261209cf';

// Số bit của tên bit (sao chép từ BIT_NAMES trong pic16.js — bảng đó không
// export nên codegen giữ 1 bản riêng; chỉ dùng để tra số bit, không ảnh
// hưởng hành vi CPU).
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

// --- Vùng nhớ cố định -------------------------------------------------------
const TEMP_BASE = 0x20;        // pool biến tạm __C_T0..__C_T47 (bank 0)
const TEMP_POOL_SIZE = 48;     // 0x20-0x4F
const ISR_TEMP_BASE = 0x1E0;   // pool biến tạm RIÊNG cho ngữ cảnh ngắt
const ISR_TEMP_POOL_SIZE = 16; // __C_I0..__C_I15 (cuối bank 3)
const USER_BANKS = [           // bank GPR cho biến người dùng
  [0xA0, 0xF0],                // bank 1: 0xA0-0xEF
  [0x110, 0x170],              // bank 2: 0x110-0x16F
  [0x190, 0x1E0],              // bank 3: 0x190-0x1DF (0x1E0-0x1EF dành cho pool ngắt)
];

// Slot trợ giúp runtime (bank 0, sau pool tạm): tên -> {addr, size}
//   0x50-0x64: bộ 16-bit cũ (__C_MA..__C_D2).
//   0x65-0x74: bộ 32-bit mới — __C_EA/EB/ER (toán hạng + kết quả chung cho
//     cả nhân và chia 32-bit, vì 2 phép không bao giờ chạy lồng nhau) và
//     __C_EQ (thương của chia 32-bit). 0x65-0x6F là GPR bank 0, 0x70-0x74
//     là RAM chung mọi bank (pic16.js mirror 0x70-0x7F, bankOf() trả -1
//     nên ensureBank không chèn BANKSEL) — đều an toàn cho slot cố định.
//   Bộ đếm vòng lặp tái dùng __C_MC (nhân) / __C_DC (chia), cờ dấu tái
//   dùng __C_SG như bản 16-bit.
//   0x75-0x78: 4 slot lưu ngữ cảnh ngắt — __C_ISW (W), __C_ISS (STATUS),
//     __C_ISP (PCLATH), __C_ISF (FSR). Nằm trong RAM chung 0x70-0x7F nên
//     prologue/epilogue không cần BANKSEL (bankOf() trả -1).
//   0x79-0x7B: 3 slot đọc mảng const từ ROM — __C_RI (chỉ số phần tử),
//     __C_RF (số byte trong phần tử: 0=thấp, 1=cao), __C_RT (địa chỉ đích
//     tạm lúc nhảy vào bảng RETLW). Cũng trong RAM chung nên helper đọc
//     ROM không cần BANKSEL.
const HELPER_SLOTS = [
  ['__C_MA', 0x50, 2], ['__C_MB', 0x52, 2], ['__C_MR', 0x54, 2], ['__C_MC', 0x56, 1],
  ['__C_DA', 0x57, 2], ['__C_DB', 0x59, 2], ['__C_DQ', 0x5B, 2], ['__C_DR', 0x5D, 2], ['__C_DC', 0x5F, 1],
  ['__C_SH', 0x60, 1], ['__C_SG', 0x61, 1],
  ['__C_D0', 0x62, 1], ['__C_D1', 0x63, 1], ['__C_D2', 0x64, 1],
  ['__C_EA', 0x65, 4], ['__C_EB', 0x69, 4], ['__C_ER', 0x6D, 4], ['__C_EQ', 0x71, 4],
  ['__C_ISW', 0x75, 1], ['__C_ISS', 0x76, 1], ['__C_ISP', 0x77, 1], ['__C_ISF', 0x78, 1],
  ['__C_RI', 0x79, 1], ['__C_RF', 0x7A, 1], ['__C_RT', 0x7B, 1],
];
const HELPER = {};
for (const [name, addr, size] of HELPER_SLOTS) HELPER[name] = { name, addr, size };

// Thanh ghi có ở mọi bank (không cần BANKSEL) + RAM chung 0x70-0x7F.
const COMMON_ADDRS = new Set([0x00, 0x02, 0x03, 0x04, 0x0a, 0x0b]);

// Tên bit -> thanh ghi chứa nó (dùng cho ident bit kiểu GIE, ADON... và
// cho member dạng INTCONbits.GIE). RA0..RE2 và TRISxN xử lý bằng mẫu riêng.
const BIT_REG = {};
{
  const groups = {
    STATUS: ['C', 'DC', 'Z', 'PD', 'TO', 'RP0', 'RP1', 'IRP', 'nPD', 'nTO', 'CARRY', 'ZERO'],
    INTCON: ['RBIF', 'INTF', 'TMR0IF', 'RBIE', 'INTE', 'TMR0IE', 'PEIE', 'GIE', 'T0IF', 'T0IE'],
    OPTION_REG: ['PS0', 'PS1', 'PS2', 'PSA', 'T0SE', 'T0CS', 'INTEDG', 'RBPU', 'nRBPU'],
    ADCON0: ['ADON', 'GO', 'GO_DONE', 'GO_nDONE', 'DONE', 'NOT_DONE', 'nDONE', 'CHS0', 'CHS1', 'CHS2', 'ADCS0', 'ADCS1'],
    PIR1: ['ADIF', 'RCIF', 'TXIF', 'TMR1IF', 'TMR2IF', 'CCP1IF', 'SSPIF', 'PSPIF'],
    PIE1: ['TMR1IE', 'TMR2IE', 'CCP1IE', 'SSPIE', 'TXIE', 'RCIE', 'ADIE', 'PSPIE'],
    PIR2: ['CCP2IF', 'BCLIF', 'EEIF', 'CMIF'],
    PIE2: ['CCP2IE', 'BCLIE', 'EEIE', 'CMIE'],
    TXSTA: ['TX9', 'TXEN', 'SYNC', 'BRGH', 'TRMT', 'TX9D', 'CSRC', 'TXD8', 'nTX8', 'TX8_9'],
    RCSTA: ['SPEN', 'RX9', 'SREN', 'CREN', 'ADDEN', 'FERR', 'OERR', 'RX9D', 'RCD8', 'RC9', 'nRC8', 'RC8_9'],
    T1CON: ['TMR1ON', 'TMR1CS', 'T1SYNC', 'NOT_T1SYNC', 'nT1SYNC', 'T1INSYNC', 'T1OSCEN', 'T1CKPS0', 'T1CKPS1'],
    T2CON: ['T2CKPS0', 'T2CKPS1', 'TMR2ON', 'TOUTPS0', 'TOUTPS1', 'TOUTPS2', 'TOUTPS3'],
    SSPCON: ['SSPM0', 'SSPM1', 'SSPM2', 'SSPM3', 'CKP', 'SSPEN', 'SSPOV', 'WCOL'],
    SSPSTAT: ['BF', 'UA', 'R_NW', 'D_NA', 'CKE', 'SMP', 'R', 'S', 'P', 'D', 'R_nW', 'D_nA', 'I2C_READ', 'I2C_START', 'I2C_STOP', 'I2C_DATA', 'nW', 'nA', 'nWRITE', 'nADDRESS', 'R_W', 'D_A', 'READ_WRITE', 'DATA_ADDRESS'],
    CCP1CON: ['CCP1M0', 'CCP1M1', 'CCP1M2', 'CCP1M3', 'CCP1Y', 'CCP1X'],
    CCP2CON: ['CCP2M0', 'CCP2M1', 'CCP2M2', 'CCP2M3', 'CCP2Y', 'CCP2X'],
    ADCON1: ['ADFM', 'PCFG0', 'PCFG1', 'PCFG2', 'PCFG3', 'ADCS2'],
    TRISE: ['PSPMODE', 'IBOV', 'OBF', 'IBF'],
    PCON: ['NOT_BOR', 'NOT_POR', 'nBOR', 'nPOR', 'nBO'],
    EECON1: ['RD', 'WR', 'WREN', 'WRERR', 'EEPGD'],
    CMCON: ['CM0', 'CM1', 'CM2', 'CIS', 'C1INV', 'C2INV', 'C1OUT', 'C2OUT'],
    CVRCON: ['CVR0', 'CVR1', 'CVR2', 'CVR3', 'CVRSS', 'CVRR', 'CVROE', 'CVREN'],
    SSPCON2: ['SEN', 'RSEN', 'PEN', 'RCEN', 'ACKEN', 'ACKDT', 'ACKSTAT', 'GCEN'],
    TRISA: ['TRISA0', 'TRISA1', 'TRISA2', 'TRISA3', 'TRISA4', 'TRISA5'],
    TRISB: ['TRISB0', 'TRISB1', 'TRISB2', 'TRISB3', 'TRISB4', 'TRISB5', 'TRISB6', 'TRISB7'],
    TRISC: ['TRISC0', 'TRISC1', 'TRISC2', 'TRISC3', 'TRISC4', 'TRISC5', 'TRISC6', 'TRISC7'],
    TRISD: ['TRISD0', 'TRISD1', 'TRISD2', 'TRISD3', 'TRISD4', 'TRISD5', 'TRISD6', 'TRISD7'],
    TRISE: ['TRISE0', 'TRISE1', 'TRISE2'],
  };
  for (const [reg, bits] of Object.entries(groups)) {
    for (const b of bits) BIT_REG[b] = reg;
  }
}

const MNEMONIC_WORDS = new Set([
  'MOVLW', 'MOVWF', 'MOVF', 'CLRF', 'CLRW', 'ADDWF', 'ADDLW', 'SUBWF', 'SUBLW',
  'ANDWF', 'ANDLW', 'IORWF', 'IORLW', 'XORWF', 'XORLW', 'INCF', 'DECFSZ', 'INCFSZ',
  'DECF', 'COMF', 'RLF', 'RRF', 'SWAPF', 'BSF', 'BCF', 'BTFSS', 'BTFSC', 'CALL',
  'GOTO', 'RETURN', 'RETLW', 'NOP', 'SLEEP', 'CLRWDT', 'RETFIE',
  'ORG', 'END', 'CBLOCK', 'ENDC', 'EQU', 'BANKSEL', 'PAGESEL', 'LIST', 'INCLUDE',
  'CONFIG', 'RADIX', 'RES', 'FILL', 'DB', 'DW', 'DT', 'DA', 'DATA', 'DE', 'IF',
  'WHILE', 'MACRO', 'ENDM', 'ENDIF', 'ENDW', 'ELSE', 'ERROR', 'SET', 'PROCESSOR',
  'ERRORLEVEL', 'TITLE', 'PAGE', 'SUBTITLE', 'MESSG', 'EXPAND', 'NOEXPAND',
  'NOLIST', 'VARIABLE', 'CONSTANT', 'HIGH', 'LOW',
  // Lưu ý: 'W' và 'F' (đích W/F của lệnh byte) KHÔNG cấm — chúng là tên
  // biến/hàm 1 chữ cái hợp lệ trong C, assembler chỉ tra chúng ở vị trí
  // toán hạng file qua bảng symbol nên không nhầm được.
]);

// Kiểu C -> độ rộng (byte) / có dấu không. 'void' không có độ rộng.

function hex2(v) { return '0x' + (v & 0xff).toString(16).toUpperCase().padStart(2, '0'); }

// Giải tên bit: 'RB0' -> {reg:'PORTB', bit:0}, 'TRISB0' -> {reg:'TRISB'},
// 'GIE' -> {reg:'INTCON', bit:7}. Trả null nếu không phải tên bit.
function resolveBitName(name) {
  let m = /^R([A-E])([0-7])$/.exec(name);
  if (m) return { reg: 'PORT' + m[1], bit: Number(m[2]) };
  m = /^TRIS([A-E])([0-7])$/.exec(name);
  if (m) return { reg: 'TRIS' + m[1], bit: Number(m[2]) };
  if (name in BIT_NAMES && name in BIT_REG) {
    return { reg: BIT_REG[name], bit: BIT_NAMES[name] };
  }
  return null;
}

// Giải member Xbits.Y: baseName 'PORTBbits' -> thanh ghi PORTB, field 'RB0'
// -> bit 0 (tra cứu BIT_NAMES trước, rồi lấy số cuối tên field).
// Trường nhiều bit (PS, CHS, ADCS...): trả {kind:'field', start, width};
// tên trường thuộc thanh ghi khác thì báo lỗi rõ (vd ADCON1bits.CHS).
function resolveMember(baseName, field) {
  const base = baseName.replace(/bits$/i, '').toUpperCase();
  if (!(base in REGISTERS)) return { error: `không hiểu thanh ghi ${baseName}` };
  if (field in FIELD_NAMES) {
    const f = FIELD_NAMES[field];
    if (f.reg !== base) return { error: `trường ${field} thuộc ${f.reg}, không phải ${base}` };
    return { kind: 'field', reg: base, regAddr: REGISTERS[base], start: f.start, width: f.width };
  }
  let bit = null;
  if (field in BIT_NAMES) bit = BIT_NAMES[field];
  else {
    const m = /(\d+)$/.exec(field);
    if (m) bit = Number(m[1]);
  }
  if (bit === null || bit < 0 || bit > 7) return { error: `không hiểu bit ${field}` };
  return { kind: 'bit', reg: base, regAddr: REGISTERS[base], bit };
}

// Tính giá trị biểu thức hằng (cho __delay_ms/us và kiểm tra hằng số).
// Trả số nguyên, hoặc null nếu không phải hằng số.
function evalConst(node) {
  if (!node) return null;
  switch (node.kind) {
    case 'num': return Math.trunc(node.value);
    case 'sizeof': {
      // Chỉ tính được sizeof(kiểu) ở đây (không có thông tin biến/mảng).
      if (node.sizeofType) {
        if (node.pointer) return 2;
        const w = { void: 1, char: 1, uchar: 1, int: 2, uint: 2, long: 4, ulong: 4 }[node.sizeofType];
        return w !== undefined ? w : null;
      }
      return null;
    }
    case 'unary': {
      const v = evalConst(node.expr);
      if (v === null) return null;
      switch (node.op) {
        case '-': return -v;
        case '+': return v;
        case '!': return v ? 0 : 1;
        case '~': return ~v;
        default: return null;
      }
    }
    case 'binary': {
      const a = evalConst(node.left);
      const b = evalConst(node.right);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? null : Math.trunc(a / b);
        case '%': return b === 0 ? null : a % b;
        case '<<': return a << b;
        // >> : a >= 0 thì dịch logic (đúng cho hằng unsigned long, vd
        // 0xFFFFFFFF >> 8); a < 0 thì dịch số học như C. Ngữ nghĩa tính
        // hằng là 32-bit (như kiểu long đích); xem evalConstExpr.
        case '>>': return a >= 0 ? (a >>> b) : (a >> b);
        case '<': return a < b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
        case '&': return a & b;
        case '|': return a | b;
        case '^': return a ^ b;
        case '&&': return (a && b) ? 1 : 0;
        case '||': return (a || b) ? 1 : 0;
        default: return null;
      }
    }
    default: return null;
  }
}

export function generateC(ast, xtalFreq = 4000000) {
  if (!ast || ast.kind !== 'program' || !Array.isArray(ast.decls)) {
    return { asm: '', asmLineToCLine: new Map(), errors: [{ line: 1, message: 'chương trình C không hợp lệ' }] };
  }
  const freq = Number(xtalFreq);
  const g = new Codegen(ast, Number.isFinite(freq) && freq > 0 ? Math.trunc(freq) : 4000000);
  return g.run();
}

class Codegen {
  constructor(ast, xtalFreq) {
    this.ast = ast;
    this.xtalFreq = xtalFreq;
    this.errors = [];
    this.errSeen = new Set();
    this.out = [];              // [{text, line}] — phần code (sau CBLOCK)
    this.allocs = [];           // [{name, addr, size}] — mọi symbol CBLOCK
    this.addrToSym = new Map(); // addr -> tên symbol đầu tiên ở đó
    this.labelN = 0;
    this.tempTop = 0;           // byte đã dùng trong pool tạm (0..48)
    this.tempBase = TEMP_BASE;  // pool tạm đang dùng (main: 0x20, ISR: 0x1E0)
    this.tempPrefix = '__C_T';  // tiền tố symbol của pool tạm đang dùng
    this.tempPoolSize = TEMP_POOL_SIZE;
    this.isrFunc = null;        // funcInfo của hàm ngắt (nếu có)
    this.curBank = -1;          // bank hiện tại: 0..3, -1 = không biết
    this.curFunc = null;        // func info đang sinh code
    this.scopes = [];           // ngăn xếp Map tên biến -> varInfo
    this.loopStack = [];        // [{breakLabel, continueLabel}]
    this.funcs = new Map();     // tên hàm -> func info
    this.globals = [];          // [{decl, info}]
    this.romArrays = [];        // mảng const toàn cục đưa xuống ROM: [{name, tableLabel, helperLabel, elemWidth, count, bytes}]
    this.strLiterals = new Map(); // chuỗi literal dùng làm giá trị -> {addr, sym}
    this.usedMul = false;
    this.usedDiv = false;
    this.usedMul32 = false;
    this.usedDiv32 = false;
    this.allocBankIdx = 0;      // con trỏ cấp phát biến người dùng
    this.allocAddr = USER_BANKS[0][0];
    this.structs = ast.structs || new Map(); // bảng struct/union (tag -> {members, size})
  }

  // Độ rộng (byte) của 1 kiểu: char/uchar = 1, int/uint = 2, long/ulong
  // = 4, con trỏ = 2, struct/union = kích thước đã đăng ký trong bảng struct.
  typeWidth(t) {
    if (t === 'char' || t === 'uchar') return 1;
    if (t === 'long' || t === 'ulong') return 4;
    if (typeof t === 'string' && (t.startsWith('struct:') || t.startsWith('union:'))) {
      const info = this.structs.get(t.slice(t.indexOf(':') + 1));
      return info ? info.size : 2;
    }
    return 2;
  }
  typeSigned(t) {
    if (typeof t === 'string' && (t.startsWith('struct:') || t.startsWith('union:'))) return false;
    return !(t === 'uchar' || t === 'uint' || t === 'ulong');
  }

  // Tính địa chỉ của 1 thành viên struct: trả {baseExpr, offsetExpr, field,
  // structType, baseAddr, baseSym} — địa chỉ thành viên =
  // genExpr(baseExpr) + genExpr(offsetExpr) (đều 16-bit). baseExpr là biểu
  // thức cho địa chỉ đầu của struct chứa nó; offsetExpr là độ lệch (byte)
  // từ đầu struct đó tới thành viên. baseAddr/baseSym chỉ có khi địa chỉ
  // đầu là cố định (biến struct / mảng struct) — để lvalue file dùng.
  //   p.x          -> base = &p (hằng địa chỉ), offset = field.offset
  //   arr[i].x     -> base = &arr, offset = i*size(struct) + field.offset
  //   p.inner.x    -> đệ quy: base/offset của inner + field.offset
  //   p->x / (*p).x-> base = p (con trỏ), offset = field.offset
  resolveStructMemberAddr(node) {
    const line = node.line;
    const num = (v) => ({ kind: 'num', value: v, type: 'int', line });
    // Cộng/nhân có gập hằng: offset của thành viên lồng (vd p.inner.x)
    // vẫn là 1 số hằng để lvalue file dùng được.
    const add = (a, b) => {
      if (a.kind === 'num' && b.kind === 'num') return num(a.value + b.value);
      return { kind: 'binary', op: '+', left: a, right: b, line };
    };
    const mul = (a, b) => {
      if (a.kind === 'num' && b.kind === 'num') return num(a.value * b.value);
      return { kind: 'binary', op: '*', left: a, right: b, line };
    };
    const b = node.base;
    let structType = null;
    let baseExpr = null;
    let baseOffsetExpr = num(0);
    let baseAddr = null;
    let baseSym = null;
    if (node.arrow) {
      // p->x: base phải là con trỏ tới struct.
      const bt = this.typeOf(b);
      if (!bt.isPointer || !bt.structType) return { error: 'truy cập -> cần con trỏ tới struct' };
      structType = bt.structType;
      baseExpr = b;
    } else if (b.kind === 'ident') {
      const v = this.lookupVar(b.name, b.line);
      if (v.isPointer || v.isArray) return { error: `${b.name} không phải biến struct` };
      if (!v.type || !(v.type.startsWith('struct:') || v.type.startsWith('union:'))) {
        return { error: `${b.name} không phải biến struct/union` };
      }
      structType = v.type;
      baseExpr = num(v.addr);
      baseAddr = v.addr;
      baseSym = v.sym;
    } else if (b.kind === 'index') {
      // arr[i].x: arr là mảng struct (hoặc con trỏ tới struct).
      const bt = this.typeOf(b);
      if (!bt.structType) return { error: 'chỉ số mảng struct cần mảng/con trỏ tới struct' };
      structType = bt.structType;
      const arrBase = b.base;
      if (arrBase && arrBase.kind === 'ident') {
        const v = this.lookupVar(arrBase.name, arrBase.line);
        // Mảng struct: địa chỉ đầu là hằng. Con trỏ tới struct: địa chỉ
        // đầu là GIÁ TRỊ con trỏ (không phải địa chỉ của biến con trỏ).
        baseExpr = v.isPointer ? arrBase : num(v.addr);
        if (!v.isPointer) { baseAddr = v.addr; baseSym = v.sym; }
      } else {
        // Con trỏ tới struct (p[i].x): địa chỉ đầu = giá trị con trỏ.
        baseExpr = arrBase;
      }
      const elemSize = this.typeWidth(structType);
      baseOffsetExpr = mul(b.index, num(elemSize));
    } else if (b.kind === 'member') {
      // p.inner.x: đệ quy — địa chỉ của inner + offset của x trong inner.
      const inner = this.resolveStructMemberAddr(b);
      if (inner.error) return inner;
      if (!inner.field.type || !(inner.field.type.startsWith('struct:') || inner.field.type.startsWith('union:'))) {
        return { error: `trường ${b.field} không phải struct/union` };
      }
      structType = inner.field.type;
      baseExpr = inner.baseExpr;
      baseOffsetExpr = inner.offsetExpr;
      baseAddr = inner.baseAddr;
      baseSym = inner.baseSym;
    } else if (b.kind === 'unary' && b.op === '*') {
      // (*p).x: p là con trỏ tới struct.
      const bt = this.typeOf(b.expr);
      if (!bt.isPointer || !bt.structType) return { error: 'truy cập thành viên qua con trỏ cần con trỏ tới struct' };
      structType = bt.structType;
      baseExpr = b.expr;
    } else {
      return { error: 'truy cập thành viên struct chưa hỗ trợ dạng này' };
    }
    const field = this.structField(structType, node.field);
    if (field.error) return { error: field.error };
    const offsetExpr = field.offset === 0 ? baseOffsetExpr : add(baseOffsetExpr, num(field.offset));
    return { baseExpr, offsetExpr, field, structType, baseAddr, baseSym };
  }

  // Tính địa chỉ 16-bit của 1 thành viên struct vào biến tạm mới.
  computeMemberAddr(resolved, line) {
    const base = this.genExpr(resolved.baseExpr, 2, true);
    const offExpr = resolved.offsetExpr;
    if (offExpr.kind === 'num' && offExpr.value === 0) return base;
    const off = this.genExpr(offExpr, 2, true);
    this.computeBinary('+', base, off, line);
    this.freeTemp(off.width);
    return base;
  }

  // Lvalue cho 1 thành viên struct: địa chỉ cố định thì lvalue file (toán
  // hạng `sym+offset`, assembler tính được SYM+3+1); địa chỉ lúc chạy
  // (con trỏ / chỉ số mảng) thì lvalue ptrindex (đọc/ghi qua INDF).
  structMemberLvalue(resolved, line) {
    const f = resolved.field;
    const isStructField = f.type && (f.type.startsWith('struct:') || f.type.startsWith('union:'));
    if (resolved.baseSym !== null && resolved.baseAddr !== null
      && resolved.offsetExpr.kind === 'num') {
      const off = resolved.offsetExpr.value;
      const addr = resolved.baseAddr + off;
      const sym = off === 0 ? resolved.baseSym : `${resolved.baseSym}+${off}`;
      return {
        kind: 'file', addr, sym, width: f.width, signed: f.elemSigned,
        isStruct: !!isStructField, structTag: isStructField ? f.type : null, line,
      };
    }
    return {
      kind: 'ptrindex', ptrNode: resolved.baseExpr, indexNode: resolved.offsetExpr,
      elemWidth: 1, elemSigned: f.elemSigned, width: f.width, signed: f.elemSigned,
      isStruct: !!isStructField, structTag: isStructField ? f.type : null, line,
    };
  }

  // Tên *bits có sẵn của SFR (vd PORTBbits) — không phải biến người dùng.
  // (Biến do user khai báo tên trùng *bits vẫn tính là biến, không phải SFR.)
  isSfrBitsName(baseName) {
    return !!baseName && baseName.endsWith('bits')
      && !this.scopes.some((s) => s.has(baseName));
  }

  // Tra 1 trường trong struct/union: {offset, width, type, isPointer,
  // isArray, arraySize, dims, elemWidth, elemSigned} hoặc {error}.
  structField(structType, fieldName) {
    if (typeof structType !== 'string'
      || (!structType.startsWith('struct:') && !structType.startsWith('union:'))) {
      return { error: `kiểu ${structType} không phải struct/union` };
    }
    const tag = structType.slice(structType.indexOf(':') + 1);
    const info = this.structs.get(tag);
    if (!info) return { error: `struct ${tag} chưa định nghĩa` };
    const m = info.members.find((x) => x.name === fieldName);
    if (!m) return { error: `${info.isUnion ? 'union' : 'struct'} ${tag} không có trường ${fieldName}` };
    return m;
  }

  err(line, message) {
    const key = `${line}|${message}`;
    if (this.errSeen.has(key)) return;
    this.errSeen.add(key);
    this.errors.push({ line: line || 1, message });
  }

  run() {
    this.prepass();
    if (this.errors.length) return { asm: '', asmLineToCLine: new Map(), errors: this.errors };
    this.emitCode();
    if (this.errors.length) return { asm: '', asmLineToCLine: new Map(), errors: this.errors };
    return { asm: this.buildAsm(), asmLineToCLine: this.buildMap(), errors: [] };
  }

  // =========================================================================
  // TIỀN XỬ LÝ: thu thập hàm, kiểm tra tên/đệ quy/con trỏ, cấp phát slot
  // =========================================================================
  prepass() {
    // Slot cố định: pool tạm + trợ giúp runtime (bank 0).
    for (let i = 0; i < TEMP_POOL_SIZE; i++) {
      this.allocs.push({ name: `__C_T${i}`, addr: TEMP_BASE + i, size: 1 });
      if (!this.addrToSym.has(TEMP_BASE + i)) this.addrToSym.set(TEMP_BASE + i, `__C_T${i}`);
    }
    // Pool tạm riêng cho ngữ cảnh ngắt (cuối bank 3): ISR + hàm nó gọi
    // dùng __C_I0..15 thay cho __C_T0..47.
    for (let i = 0; i < ISR_TEMP_POOL_SIZE; i++) {
      this.allocs.push({ name: `__C_I${i}`, addr: ISR_TEMP_BASE + i, size: 1 });
      if (!this.addrToSym.has(ISR_TEMP_BASE + i)) this.addrToSym.set(ISR_TEMP_BASE + i, `__C_I${i}`);
    }
    for (const [name, addr, size] of HELPER_SLOTS) {
      this.allocs.push({ name, addr, size });
      if (!this.addrToSym.has(addr)) this.addrToSym.set(addr, name);
    }

    // Thu thập hàm (bỏ prototype body=null) + biến toàn cục.
    const seenNames = new Map(); // tên thường -> {kind, line} (không phân biệt hoa/thường)
    const claimName = (name, kind, line, isExtern = false) => {
      const up = name.toUpperCase();
      if (up.startsWith('__C_')) { this.err(line, `tên ${name} trùng với tên hệ thống`); return; }
      // Tên hệ thống (thanh ghi/bit/mnemonic) kiểm tra PHÂN BIỆT hoa/thường
      // như C thật: bit XC8 'P' (SSPSTAT) chặn biến tên 'P' nhưng KHÔNG chặn
      // biến 'p' (khác identifier). Chỉ trùng tên giữa các tên người dùng mới
      // không phân biệt hoa/thường (seenNames dùng up).
      if (name in REGISTERS || name in BIT_NAMES || MNEMONIC_WORDS.has(name) || name.toLowerCase().endsWith('bits')) {
        this.err(line, `tên ${name} trùng với tên hệ thống`);
        return;
      }
      const prev = seenNames.get(up);
      if (prev) {
        // extern + định nghĩa (hoặc extern + extern) cùng tên là hợp lệ
        // trong C: khai báo extern không phải định nghĩa. Chỉ 2 định nghĩa
        // thật mới là trùng tên.
        if (kind === 'biến' && prev.kind === 'biến' && (prev.extern || isExtern)) return;
        this.err(line, `tên ${name} trùng với tên ${prev.kind} ${prev.name} (không phân biệt hoa/thường)`);
      } else seenNames.set(up, { kind, name, extern: isExtern });
    };
    const funcDefs = [];
    for (const d of this.ast.decls) {
      if (d.kind === 'func') {
        if (d.body) {
          claimName(d.name, 'hàm', d.line);
          if (d.pointer && d.pointer > 1) this.err(d.line, 'chưa hỗ trợ con trỏ nhiều cấp');
          funcDefs.push(d);
        }
      } else if (d.kind === 'vardecl') {
        claimName(d.name, 'biến', d.line, !!d.extern);
      }
    }
    for (const fn of funcDefs) {
      const retWidth = fn.pointer ? 2 : fn.returnType === 'void' ? 0 : this.typeWidth(fn.returnType);
      const info = {
        def: fn, name: fn.name, returnType: fn.returnType,
        isr: !!fn.isr, isrContext: false,
        retWidth, retSigned: fn.pointer ? false : this.typeSigned(fn.returnType),
        retIsPointer: !!fn.pointer,
        retElemWidth: fn.pointer ? this.typeWidth(fn.returnType) : 1,
        retElemSigned: fn.pointer ? this.typeSigned(fn.returnType) : false,
        label: `__C_FN_${fn.name}`, retLabel: `__C_FN_${fn.name}_RET`,
        retSym: null, retAddr: null, params: [], localCount: 0,
      };
      this.funcs.set(fn.name, info);
      fn.params.forEach((p, i) => {
        // Tên tham số KHÔNG kiểm tra trùng toàn cục: tham số sống trong
        // phạm vi hàm, che tên toàn cục là hợp lệ; slot __P_<hàm>_<i> cũng
        // riêng từng hàm nên không đụng nhau.
        if (p.pointer && p.pointer > 1) this.err(fn.line, 'chưa hỗ trợ con trỏ nhiều cấp');
        const w = p.pointer ? 2 : this.typeWidth(p.type);
        const slot = this.allocNamed(`__P_${fn.name}_${i}`, w, fn.line);
        // Tham số mảng nhiều chiều (void f(int a[2][3])): decay thành con
        // trỏ tới HÀNG; elemWidth vẫn là độ rộng phần tử gốc (int -> 2),
        // dims = các chiều của hàng ([2,3] — chiều đầu mất khi decay nhưng
        // giữ lại để tính bước nhảy cho chỉ số thứ 2 trở đi).
        info.params.push({ name: p.name, type: p.type, width: w, signed: p.pointer ? false : this.typeSigned(p.type), addr: slot ? slot.addr : 0, sym: slot ? slot.name : '', isPointer: !!p.pointer, elemWidth: this.typeWidth(p.type), elemSigned: this.typeSigned(p.type), dims: p.dims || null });
      });
      if (retWidth > 0) {
        const slot = this.allocNamed(`__R_${fn.name}`, retWidth, fn.line);
        info.retSym = slot ? slot.name : '';
        info.retAddr = slot ? slot.addr : 0;
      }
    }

    // Biến toàn cục.
    for (const d of this.ast.decls) {
      if (d.kind !== 'vardecl') continue;
      // Khai báo extern mà cùng file đã có định nghĩa thật thì bỏ qua
      // (dùng slot của định nghĩa); extern không có định nghĩa thì cấp
      // phát như biến tạm định nghĩa (khởi tạo 0).
      if (d.extern) {
        const hasDef = this.ast.decls.some((x) => x.kind === 'vardecl'
          && x.name.toUpperCase() === d.name.toUpperCase() && !x.extern);
        if (hasDef) continue;
      }
      const info = this.allocVarDecl(d);
      if (info) this.globals.push({ decl: d, info });
    }
    // Biến cục bộ từng hàm (đi bộ toàn bộ thân hàm, mỗi khai báo 1 slot).
    for (const fn of funcDefs) {
      const info = this.funcs.get(fn.name);
      this.walkStmtForAlloc(fn.body, info);
    }

    // Chuỗi literal dùng làm giá trị (vd truyền "abc" vào hàm, gán cho
    // con trỏ): cấp 1 slot riêng cho mỗi chuỗi khác nhau. Nội dung được
    // ghi vào slot lúc khởi động (__C_START, xem emitCode). Chuỗi khởi
    // tạo mảng (char s[] = "abc") KHÔNG vào đây — nó nằm trong slot mảng.
    const strFound = this.collectStrLiterals();
    let strIdx = 0;
    for (const [value, line] of strFound) {
      const slot = this.allocNamed(`__C_S${strIdx++}`, value.length + 1, line);
      if (slot) this.strLiterals.set(value, { addr: slot.addr, sym: slot.name });
    }

    // Đồ thị gọi hàm -> phát hiện đệ quy (trực tiếp/gián tiếp).
    const callGraph = this.checkRecursion(funcDefs);
    // --- Ngữ cảnh ngắt (tái dùng đồ thị gọi hàm) ---
    // ISR (checkSemantics đã chặn 2 ISR; đây chỉ chọn ISR để sinh vector).
    const isrDefs = funcDefs.filter((fn) => fn.isr);
    if (isrDefs.length > 0) {
      const info = this.funcs.get(isrDefs[0].name);
      if (info) this.isrFunc = info;
    }
    // Hàm nào chạy trong ISR (ISR + hàm nó gọi, bắc cầu) dùng pool tạm
    // riêng __C_I0..15. Hàm vừa được gọi từ ISR vừa từ code thường thì
    // KHÔNG an toàn (XC8 nhân đôi hàm cho 2 ngữ cảnh, cx8 chưa làm) nên
    // báo lỗi rõ thay vì chạy sai lặng. Hàm thư viện (__delay_ms, strlen,
    // ...) không có trong this.funcs nên tự bỏ qua ở vòng kiểm tra.
    const reachableFrom = (roots) => {
      const seen = new Set();
      const q = [...roots];
      while (q.length) {
        const n = q.pop();
        if (seen.has(n)) continue;
        seen.add(n);
        const next = callGraph.get(n);
        if (next) for (const m of next) if (!seen.has(m)) q.push(m);
      }
      return seen;
    };
    const isrReachable = this.isrFunc ? reachableFrom([this.isrFunc.name]) : new Set();
    const mainReachable = reachableFrom(['main']);
    const isrNamesSet = new Set(isrDefs.map((fn) => fn.name));
    for (const name of isrReachable) {
      if (isrNamesSet.has(name)) continue; // gọi trực tiếp ISR đã có lỗi riêng
      const info = this.funcs.get(name);
      if (!info || !mainReachable.has(name)) continue;
      this.err(info.def.line, `hàm ${name} được gọi cả từ hàm ngắt và từ code thường — cx8 chưa nhân đôi hàm cho 2 ngữ cảnh (biến tạm sẽ bị đè), hãy tách thành 2 hàm riêng (một cho ngắt, một cho code thường)`);
    }
    for (const fn of funcDefs) {
      const info = this.funcs.get(fn.name);
      if (info) info.isrContext = isrReachable.has(fn.name);
    }
    // case trùng giá trị trong mỗi switch.
    for (const fn of funcDefs) this.walkStmtForSwitch(fn.body);
  }

  // Cấp phát địa chỉ cho 1 VarDecl. Trả varInfo, gắn lên node._info.
  // Trả null khi lỗi (đã ghi errors).
  allocVarDecl(d) {
    if (d.pointer && d.pointer > 1) { this.err(d.line, 'chưa hỗ trợ con trỏ nhiều cấp'); return null; }
    if (d.pointer && d.isArray) { this.err(d.line, 'chưa hỗ trợ mảng con trỏ'); return null; }
    const width = d.pointer ? 2 : this.typeWidth(d.type);
    const signed = d.pointer ? false : this.typeSigned(d.type);
    let count = 1;
    let elemWidth = this.typeWidth(d.type);
    let dims = null;
    if (d.isArray) {
      const r = this.resolveArrayDims(d);
      if (!r) {
        this.err(d.line, `mảng ${d.name} chưa rõ kích thước`);
        return null;
      }
      count = r.count;
      dims = r.dims;
      if (count <= 0) { this.err(d.line, `mảng ${d.name} chưa rõ kích thước`); return null; }
      const flatLen = this.flatInitLength(d.init);
      if (flatLen !== null && flatLen > count) {
        this.err(d.line, `quá nhiều phần tử khởi tạo cho mảng ${d.name}`);
        return null;
      }
      if (d.init && d.init.kind === 'str' && d.arraySize !== null && d.arraySize !== undefined
        && d.init.value.length + 1 > d.arraySize) {
        this.err(d.line, `chuỗi khởi tạo dài hơn mảng ${d.name}`);
        return null;
      }
    } else if (d.init && d.init.kind === 'str') {
      // Chuỗi literal chỉ khởi tạo được mảng char hoặc con trỏ (con trỏ
      // nhận địa chỉ vùng nhớ tạm, genVarDeclInit xử lý qua genExpr).
      if (!d.pointer) {
        this.err(d.line, 'chuỗi chỉ dùng để khởi tạo mảng char hoặc con trỏ');
        return null;
      }
    }
    const total = d.isArray ? elemWidth * count : width;
    // Mảng const toàn cục: thử RAM trước (để mảng nhỏ vẫn truyền được
    // vào hàm bằng con trỏ như code cũ — vd LCD_CreateChar(0, pat));
    // chỉ khi không vừa 1 bank mới đưa xuống ROM (bảng RETLW).
    let slot = null;
    let rom = null;
    if (d.const && d.isArray && !d.pointer) {
      slot = this.tryAllocNamed(d.name, total);
      if (!slot) {
        if (elemWidth > 2) {
          this.err(d.line, `mảng const ${d.name} dài ${total} byte, không vừa RAM (bank GPR lớn nhất 96 byte) và phần tử ${d.type} rộng ${elemWidth} byte nên chưa đưa xuống ROM được (ROM chỉ hỗ trợ char/int) — tách nhỏ mảng`);
          return null;
        }
        if (total > 256) {
          this.err(d.line, `mảng const ${d.name} dài ${total} byte: vượt cả giới hạn 256 byte của 1 bảng ROM lẫn bank RAM lớn nhất (96 byte) — tách nhỏ mảng`);
          return null;
        }
        const bytes = this.constArrayBytes(d, count, elemWidth);
        if (bytes === null) return null; // đã báo lỗi trong constArrayBytes
        rom = {
          name: d.name,
          tableLabel: `__C_ROMTAB_${d.name.toUpperCase()}`,
          helperLabel: `__C_ROM_${d.name.toUpperCase()}`,
          elemWidth, count, bytes,
        };
        this.romArrays.push(rom);
      }
    }
    if (!slot && !rom) {
      slot = this.allocNamed(d.name, total, d.line);
      if (!slot) return null;
    }
    if (rom) {
      const info = {
        name: d.name, addr: 0, sym: '', type: d.type,
        width: total,
        signed, isArray: true, elemWidth, elemSigned: this.typeSigned(d.type), count,
        isPointer: false, dims, isRom: true, romTable: rom.tableLabel, romHelper: rom.helperLabel,
      };
      d._info = info;
      return info;
    }
    const info = {
      name: d.name, addr: slot.addr, sym: slot.name, type: d.type,
      width: d.isArray ? elemWidth * count : width,
      signed, isArray: !!d.isArray, elemWidth, elemSigned: this.typeSigned(d.type), count,
      isPointer: !!d.pointer, dims,
    };
    d._info = info;
    return info;
  }

  // Tính các byte (little-endian theo từng phần tử) cho mảng const toàn
  // cục đưa xuống ROM. Trả null khi lỗi (đã ghi errors).
  constArrayBytes(d, count, elemWidth) {
    if (d.type && (d.type.startsWith('struct:') || d.type.startsWith('union:'))) {
      this.err(d.line, `mảng const ${d.name}: mảng struct/union chưa đưa xuống ROM được`);
      return null;
    }
    const bytes = new Array(count * elemWidth).fill(0);
    if (!d.init) return bytes; // const không khởi tạo: toàn 0 (như XC8)
    if (d.init.kind === 'str') {
      const chars = [...d.init.value].map((c) => c.charCodeAt(0) & 0xff);
      chars.push(0); // '\0' kết chuỗi
      for (let i = 0; i < Math.min(chars.length, count); i++) bytes[i] = chars[i];
      return bytes;
    }
    if (!Array.isArray(d.init)) {
      this.err(d.line, `mảng const ${d.name}: khởi tạo mảng phải dùng { } hoặc chuỗi`);
      return null;
    }
    // Làm phẳng khởi tạo lồng nhau {{1,2},{3,4}} -> [1,2,3,4].
    const flat = [];
    const flatten = (xs) => {
      for (const x of xs) {
        if (Array.isArray(x)) flatten(x);
        else flat.push(x);
      }
    };
    flatten(d.init);
    for (let j = 0; j < flat.length && j < count; j++) {
      const v = evalConst(flat[j]);
      if (v === null) {
        this.err(d.line, `mảng const ${d.name}: phần tử khởi tạo thứ ${j + 1} không phải hằng số — mảng không vừa RAM nên cần đưa xuống ROM, mà ROM chỉ nhận hằng số`);
        return null;
      }
      for (let i = 0; i < elemWidth; i++) bytes[j * elemWidth + i] = (v >> (8 * i)) & 0xff;
    }
    return bytes;
  }

  // Thử cấp phát n byte cho biến người dùng (không cắt qua ranh giới
  // bank); trả {name, addr} hoặc null khi không vừa. KHÔNG báo lỗi và
  // KHÔNG đổi trạng thái cấp phát khi thất bại — để mảng const thử RAM
  // trước, không vừa thì rơi xuống ROM mà không làm lệch các biến sau.
  tryAllocNamed(name, n) {
    let addr = -1;
    let bankIdx = this.allocBankIdx, allocAddr = this.allocAddr;
    while (bankIdx < USER_BANKS.length) {
      const [start, end] = USER_BANKS[bankIdx];
      if (allocAddr < start) allocAddr = start;
      if (allocAddr + n <= end) {
        addr = allocAddr;
        allocAddr += n;
        break;
      }
      bankIdx++;
      if (bankIdx < USER_BANKS.length) allocAddr = USER_BANKS[bankIdx][0];
    }
    if (addr < 0) return null;
    this.allocBankIdx = bankIdx;
    this.allocAddr = allocAddr;
    this.allocs.push({ name, addr, size: n });
    if (!this.addrToSym.has(addr)) this.addrToSym.set(addr, name);
    return { name, addr };
  }

  // Cấp phát n byte cho biến người dùng (không cắt qua ranh giới bank).
  allocNamed(name, n, line) {
    const slot = this.tryAllocNamed(name, n);
    if (!slot) {
      // Nói rõ cần bao nhiêu byte liền nhau và vì sao không vừa: biến
      // không được cắt qua ranh giới bank (bank GPR lớn nhất 96 byte),
      // nên mảng int16 dài vẫn tràn dù tổng RAM trống còn đủ. Mảng hằng
      // lớn thì khai báo const để đưa xuống ROM.
      this.err(line || 1, `tràn bộ nhớ RAM: không đủ chỗ cho ${name} (${n} byte liền nhau; biến không được cắt qua ranh giới bank, bank GPR lớn nhất 96 byte). Mảng hằng lớn hãy khai báo const để đưa xuống ROM, hoặc tách nhỏ mảng`);
      return null;
    }
    return slot;
  }

  // Đi bộ câu lệnh để cấp phát biến cục bộ (mỗi khai báo 1 slot riêng).
  walkStmtForAlloc(stmt, fnInfo) {
    if (!stmt) return;
    if (Array.isArray(stmt)) { for (const s of stmt) this.walkStmtForAlloc(s, fnInfo); return; }
    switch (stmt.kind) {
      case 'vardecl': {
        // Tính đúng độ rộng TRƯỚC khi cấp slot: con trỏ chiếm 2 byte
        // (địa chỉ 16-bit), không phải typeWidth của kiểu gốc.
        if (stmt.pointer && stmt.pointer > 1) this.err(stmt.line, 'chưa hỗ trợ con trỏ nhiều cấp');
        if (stmt.pointer && stmt.isArray) this.err(stmt.line, 'chưa hỗ trợ mảng con trỏ');
        const baseWidth = this.typeWidth(stmt.type);
        const allocWidth = stmt.pointer ? 2
          : stmt.isArray ? baseWidth * this.arrayCountOf(stmt) : baseWidth;
        const slot = this.allocNamed(`__L_${fnInfo.name}_${fnInfo.localCount++}`, allocWidth, stmt.line);
        if (slot) {
          const rd = stmt.isArray ? this.resolveArrayDims(stmt) : null;
          stmt._info = {
            name: stmt.name, addr: slot.addr, sym: slot.name, type: stmt.type,
            width: allocWidth,
            signed: stmt.pointer ? false : this.typeSigned(stmt.type), isArray: !!stmt.isArray,
            elemWidth: baseWidth, elemSigned: this.typeSigned(stmt.type),
            count: stmt.isArray ? this.arrayCountOf(stmt) : 1,
            isPointer: !!stmt.pointer, static: !!stmt.static,
            dims: rd ? rd.dims : null,
          };
        } else {
          // allocVarDecl đã báo lỗi tràn RAM; vẫn gắn info giả để khỏi crash
          stmt._info = { name: stmt.name, addr: 0, sym: '__C_T0', type: stmt.type, width: baseWidth, signed: this.typeSigned(stmt.type), isArray: !!stmt.isArray, elemWidth: baseWidth, elemSigned: this.typeSigned(stmt.type), count: 1, isPointer: !!stmt.pointer, static: !!stmt.static, dims: null };
        }
        // Kiểm tra chuỗi / kích thước mảng như biến toàn cục.
        if (!stmt.isArray && stmt.init && stmt.init.kind === 'str' && !stmt.pointer) this.err(stmt.line, 'chuỗi chỉ dùng để khởi tạo mảng char hoặc con trỏ');
        if (stmt.isArray && stmt.arraySize === null && !(stmt.init && (stmt.init.kind === 'str' || Array.isArray(stmt.init)))) {
          this.err(stmt.line, `mảng ${stmt.name} chưa rõ kích thước`);
        }
        if (stmt.isArray && Array.isArray(stmt.init) && stmt.arraySize !== null && stmt.init.length > stmt.arraySize) {
          this.err(stmt.line, `quá nhiều phần tử khởi tạo cho mảng ${stmt.name}`);
        }
        break;
      }
      case 'block':
        for (const s of stmt.stmts) this.walkStmtForAlloc(s, fnInfo);
        break;
      case 'if':
        this.walkStmtForAlloc(stmt.then, fnInfo);
        if (stmt.else) this.walkStmtForAlloc(stmt.else, fnInfo);
        break;
      case 'while': case 'dowhile':
        this.walkStmtForAlloc(stmt.body, fnInfo);
        break;
      case 'for':
        if (stmt.init) this.walkStmtForAlloc(stmt.init, fnInfo);
        this.walkStmtForAlloc(stmt.body, fnInfo);
        break;
      case 'switch':
        for (const c of stmt.cases) for (const s of c.stmts) this.walkStmtForAlloc(s, fnInfo);
        if (stmt.defaultStmts) for (const s of stmt.defaultStmts) this.walkStmtForAlloc(s, fnInfo);
        break;
      default:
        break;
    }
  }

  // Đếm số phần tử lá của khởi tạo mảng (làm phẳng {{1,2},{3,4}} -> 4;
  // chuỗi -> độ dài + 1). Trả null nếu không có khởi tạo.
  flatInitLength(init) {
    if (!init) return null;
    if (init.kind === 'str') return init.value.length + 1;
    if (!Array.isArray(init)) return null;
    let n = 0;
    const walk = (xs) => { for (const x of xs) { if (Array.isArray(x)) walk(x); else n++; } };
    walk(init);
    return n;
  }

  // Giải chiều mảng: trả {count, dims} (dims đã suy ra chiều đầu nếu trống
  // [], vd int m[][3] = {{1,2,3},{4,5,6}} -> dims [2,3]). Trả null khi
  // không giải được (bên gọi báo lỗi).
  resolveArrayDims(d) {
    let dims = d.arrayDims ? [...d.arrayDims] : null;
    if (!dims) {
      if (d.arraySize !== null && d.arraySize !== undefined) {
        return { count: d.arraySize, dims: [d.arraySize] };
      }
      const flat = this.flatInitLength(d.init);
      if (flat === null) return null;
      return { count: flat, dims: [flat] };
    }
    if (dims[0] === null) {
      const flat = this.flatInitLength(d.init);
      if (flat === null) return null;
      const rest = dims.slice(1).reduce((a, b) => a * b, 1);
      if (rest <= 0 || flat % rest !== 0) return null;
      dims[0] = flat / rest;
    }
    return { count: dims.reduce((a, b) => a * b, 1), dims };
  }

  arrayCountOf(d) {
    const r = this.resolveArrayDims(d);
    return r ? r.count : 1;
  }

  // Thu thập các khai báo biến static cục bộ trong 1 cây câu lệnh (để
  // khởi tạo 1 lần ở __C_START). Đi bộ cùng các nhánh như walkStmtForAlloc.
  collectStaticLocals(stmt, out) {
    if (!stmt) return;
    if (Array.isArray(stmt)) { for (const s of stmt) this.collectStaticLocals(s, out); return; }
    switch (stmt.kind) {
      case 'vardecl':
        if (stmt.static) out.push(stmt);
        break;
      case 'block':
        for (const s of stmt.stmts) this.collectStaticLocals(s, out);
        break;
      case 'if':
        this.collectStaticLocals(stmt.then, out);
        if (stmt.else) this.collectStaticLocals(stmt.else, out);
        break;
      case 'while': case 'dowhile':
        this.collectStaticLocals(stmt.body, out);
        break;
      case 'for':
        if (stmt.init) this.collectStaticLocals(stmt.init, out);
        this.collectStaticLocals(stmt.body, out);
        break;
      case 'switch':
        for (const c of stmt.cases) for (const s of c.stmts) this.collectStaticLocals(s, out);
        if (stmt.defaultStmts) for (const s of stmt.defaultStmts) this.collectStaticLocals(s, out);
        break;
      default:
        break;
    }
  }

  // Thu thập tên hàm được gọi trong 1 biểu thức (kèm dòng + hàm chứa).
  collectCallsExpr(node, out) {
    if (!node) return;
    if (Array.isArray(node)) { for (const e of node) this.collectCallsExpr(e, out); return; }
    switch (node.kind) {
      case 'call': out.push({ name: node.name, line: node.line }); for (const a of node.args) this.collectCallsExpr(a, out); break;
      case 'binary': this.collectCallsExpr(node.left, out); this.collectCallsExpr(node.right, out); break;
      case 'unary': this.collectCallsExpr(node.expr, out); break;
      case 'assign': this.collectCallsExpr(node.target, out); this.collectCallsExpr(node.value, out); break;
      case 'index': this.collectCallsExpr(node.base, out); this.collectCallsExpr(node.index, out); break;
      case 'ternary': this.collectCallsExpr(node.cond, out); this.collectCallsExpr(node.then, out); this.collectCallsExpr(node.else, out); break;
      case 'comma': this.collectCallsExpr(node.left, out); this.collectCallsExpr(node.right, out); break;
      default: break;
    }
  }

  collectCallsStmt(stmt, out) {
    if (!stmt) return;
    if (Array.isArray(stmt)) { for (const s of stmt) this.collectCallsStmt(s, out); return; }
    switch (stmt.kind) {
      case 'vardecl': if (stmt.init) this.collectCallsExpr(stmt.init, out); break;
      case 'expr': if (stmt.expr) this.collectCallsExpr(stmt.expr, out); break;
      case 'if': this.collectCallsExpr(stmt.cond, out); this.collectCallsStmt(stmt.then, out); if (stmt.else) this.collectCallsStmt(stmt.else, out); break;
      case 'while': case 'dowhile': this.collectCallsExpr(stmt.cond, out); this.collectCallsStmt(stmt.body, out); break;
      case 'for':
        if (stmt.init) this.collectCallsStmt(stmt.init, out);
        if (stmt.cond) this.collectCallsExpr(stmt.cond, out);
        if (stmt.incr) this.collectCallsExpr(stmt.incr, out);
        this.collectCallsStmt(stmt.body, out);
        break;
      case 'switch':
        this.collectCallsExpr(stmt.expr, out);
        for (const c of stmt.cases) for (const s of c.stmts) this.collectCallsStmt(s, out);
        if (stmt.defaultStmts) for (const s of stmt.defaultStmts) this.collectCallsStmt(s, out);
        break;
      case 'return': if (stmt.expr) this.collectCallsExpr(stmt.expr, out); break;
      case 'block': for (const s of stmt.stmts) this.collectCallsStmt(s, out); break;
      default: break;
    }
  }

  // Thu thập chuỗi literal dùng làm GIÁ TRỊ (trả Map value -> line xuất
  // hiện đầu tiên). Khởi tạo mảng bằng chuỗi (char s[] = "abc") KHÔNG
  // thu thập — chuỗi đó nằm trong slot của mảng. Toán hạng sizeof cũng
  // không thu thập (sizeof không tính giá trị lúc chạy, chỉ cần độ dài).
  collectStrLiterals() {
    const found = new Map();
    const expr = (node) => {
      if (!node) return;
      if (Array.isArray(node)) { for (const e of node) expr(e); return; }
      switch (node.kind) {
        case 'str':
          if (!found.has(node.value)) found.set(node.value, node.line);
          break;
        case 'call': for (const a of node.args) expr(a); break;
        case 'binary': expr(node.left); expr(node.right); break;
        case 'unary': expr(node.expr); break;
        case 'assign': expr(node.target); expr(node.value); break;
        case 'index': expr(node.base); expr(node.index); break;
        case 'ternary': expr(node.cond); expr(node.then); expr(node.else); break;
        case 'comma': expr(node.left); expr(node.right); break;
        case 'sizeof': break; // không tính giá trị -> không cần vùng nhớ
        default: break;
      }
    };
    const stmt = (s) => {
      if (!s) return;
      if (Array.isArray(s)) { for (const x of s) stmt(x); return; }
      switch (s.kind) {
        case 'vardecl':
          if (s.isArray && s.init && s.init.kind === 'str') break;
          if (s.init) expr(s.init);
          break;
        case 'expr': if (s.expr) expr(s.expr); break;
        case 'if': expr(s.cond); stmt(s.then); if (s.else) stmt(s.else); break;
        case 'while': case 'dowhile': expr(s.cond); stmt(s.body); break;
        case 'for':
          if (s.init) stmt(s.init);
          if (s.cond) expr(s.cond);
          if (s.incr) expr(s.incr);
          stmt(s.body);
          break;
        case 'switch':
          expr(s.expr);
          for (const c of s.cases) for (const x of c.stmts) stmt(x);
          if (s.defaultStmts) for (const x of s.defaultStmts) stmt(x);
          break;
        case 'return': if (s.expr) expr(s.expr); break;
        case 'block': for (const x of s.stmts) stmt(x); break;
        default: break;
      }
    };
    for (const d of this.ast.decls) {
      if (d.kind === 'vardecl') {
        if (d.isArray && d.init && d.init.kind === 'str') continue;
        if (d.init) expr(d.init);
      } else if (d.kind === 'func' && d.body) {
        stmt(d.body);
      }
    }
    return found;
  }

  checkRecursion(funcDefs) {
    const graph = new Map(); // tên hàm -> Set tên hàm được gọi
    const callSites = [];    // {caller, callee, line}
    for (const fn of funcDefs) {
      const sites = [];
      this.collectCallsStmt(fn.body, sites);
      const callees = new Set();
      for (const s of sites) {
        if (s.name === '__delay_ms' || s.name === '__delay_us') continue;
        callees.add(s.name);
        callSites.push({ caller: fn.name, callee: s.name, line: s.line });
      }
      graph.set(fn.name, callees);
    }
    // callee có với tới caller không (DFS)?
    const reaches = (from, target, seen = new Set()) => {
      if (from === target) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      const next = graph.get(from);
      if (!next) return false;
      for (const n of next) if (reaches(n, target, seen)) return true;
      return false;
    };
    for (const s of callSites) {
      if (!this.funcs.has(s.callee)) continue; // hàm lạ: frontend đã báo
      if (reaches(s.callee, s.caller)) {
        this.err(s.line, 'gọi hàm đệ quy (chưa hỗ trợ)');
      }
    }
    return graph; // prepass tái dùng cho phân tích ngữ cảnh ngắt
  }

  walkStmtForSwitch(stmt) {
    if (!stmt) return;
    if (Array.isArray(stmt)) { for (const s of stmt) this.walkStmtForSwitch(s); return; }
    switch (stmt.kind) {
      case 'switch': {
        const seen = new Set();
        for (const c of stmt.cases) {
          if (seen.has(c.value)) this.err(stmt.line, `giá trị case ${c.value} bị trùng`);
          seen.add(c.value);
          for (const s of c.stmts) this.walkStmtForSwitch(s);
        }
        if (stmt.defaultStmts) for (const s of stmt.defaultStmts) this.walkStmtForSwitch(s);
        break;
      }
      case 'block': for (const s of stmt.stmts) this.walkStmtForSwitch(s); break;
      case 'if': this.walkStmtForSwitch(stmt.then); if (stmt.else) this.walkStmtForSwitch(stmt.else); break;
      case 'while': case 'dowhile': this.walkStmtForSwitch(stmt.body); break;
      case 'for': if (stmt.init) this.walkStmtForSwitch(stmt.init); this.walkStmtForSwitch(stmt.body); break;
      default: break;
    }
  }

  // =========================================================================
  // PHÁT LỆNH + THEO DÕI BANK + BIẾN TẠM
  // =========================================================================
  emit(text, line = null) { this.out.push({ text, line: line || null }); }
  newLabel() { return `__C_L${++this.labelN}`; }

  // Phát nhãn. Mọi nhãn nhảy đều reset bank về "không biết", TRỪ nhãn
  // keepBank (vòng lặp delay / hàm trợ giúp — mọi slot đều ở bank 0 và
  // chu kỳ đã tính chính xác, không được chèn BANKSEL giữa chừng).
  emitLabel(name, line = null, keepBank = false) {
    this.emit(`${name}:`, line);
    if (!keepBank) this.curBank = -1;
  }

  bankOf(addr) {
    if (COMMON_ADDRS.has(addr & 0x7f) && addr < 0x20) return -1;
    if (addr >= 0x70 && addr <= 0x7f) return -1; // RAM chung
    return (addr >> 7) & 3;
  }

  // Đảm bảo bank hiện tại đúng cho địa chỉ addr. symName là tên symbol
  // (CBLOCK / thanh ghi) để BANKSEL tra được. Không chèn gì nếu đã đúng bank.
  // CHỈ gọi khi vị trí hiện tại KHÔNG nằm ngay sau 1 lệnh skip.
  ensureBank(addr, symName, line = null) {
    const b = this.bankOf(addr);
    if (b < 0 || this.curBank === b) return;
    const sym = symName || this.addrToSym.get(addr) || `0x${addr.toString(16).toUpperCase()}`;
    this.emit(`BANKSEL ${sym}`, line);
    this.curBank = b;
  }

  // --- Biến tạm (pool __C_T0..47, ngăn xếp; ngữ cảnh ngắt dùng pool
  // riêng __C_I0..15 — xem tempBase/tempPrefix/tempPoolSize, genFunction
  // chuyển pool khi sinh code cho ISR và hàm nó gọi) ----------------------
  allocTemp(n) {
    if (this.tempTop + n > this.tempPoolSize) {
      this.err(1, 'biểu thức quá phức tạp (hết biến tạm)');
      return { addr: this.tempBase, sym: `${this.tempPrefix}0`, width: n, signed: false };
    }
    const off = this.tempTop;
    this.tempTop += n;
    return { addr: this.tempBase + off, sym: `${this.tempPrefix}${off}`, width: n, signed: false };
  }
  freeTemp(n) { this.tempTop = Math.max(0, this.tempTop - n); }
  // Biến tạm đang ở đỉnh ngăn xếp, đổi độ rộng tại chỗ (dùng cho ++/cast).
  resizeTopTemp(t, newWidth) {
    const base = t.addr - this.tempBase;
    this.tempTop = base + newWidth;
    t.width = newWidth;
  }

  // --- Lệnh cơ bản trên 1 byte file -----------------------------------------
  ref(sym, i) { return i === 0 ? sym : `${sym}+${i}`; }
  emitMovlw(v, line) { this.emit(`MOVLW ${hex2(v)}`, line); }
  emitMovfW(addr, sym, i, line) {
    this.ensureBank(addr + i, sym, line);
    this.emit(`MOVF ${this.ref(sym, i)}, W`, line);
  }
  emitMovwf(addr, sym, i, line) {
    this.ensureBank(addr + i, sym, line);
    this.emit(`MOVWF ${this.ref(sym, i)}`, line);
  }
  emitClrf(addr, sym, i, line) {
    this.ensureBank(addr + i, sym, line);
    this.emit(`CLRF ${this.ref(sym, i)}`, line);
  }
  // Ghi 1 byte hằng vào file.
  setByte(addr, sym, i, value, line) {
    this.emitMovlw(value, line);
    this.emitMovwf(addr, sym, i, line);
  }

  // Chép giá trị src (temp/var, có thể hẹp hơn dst) vào dst (địa chỉ + tên).
  // Hẹp hơn thì lấp byte cao: mở rộng dấu nếu src.signed, ngược lại lấp 0.
  // Rộng hơn thì cắt (chỉ chép dstWidth byte thấp).
  copyValue(src, dstAddr, dstSym, dstWidth, line) {
    const n = Math.min(src.width, dstWidth);
    for (let i = 0; i < n; i++) {
      this.emitMovfW(src.addr, src.sym, i, line);
      this.emitMovwf(dstAddr, dstSym, i, line);
    }
    if (dstWidth > src.width) this.fillHigh(dstAddr, dstSym, src, dstWidth, line);
  }

  // Địa chỉ 16-bit của 1 lvalue vào biến tạm mới (2 byte).
  lvalueAddrTemp(lv, line) {
    if (lv.kind === 'file') {
      const r = this.allocTemp(2);
      r.signed = false;
      this.setByte(r.addr, r.sym, 0, lv.addr & 0xff, line);
      this.setByte(r.addr, r.sym, 1, (lv.addr >> 8) & 0xff, line);
      return r;
    }
    return this.computeEffAddr(lv, line);
  }

  // Tăng 1 biến tạm 16-bit lên 1 (có nhớ sang byte cao khi byte thấp tràn).
  incTemp16(t, line) {
    this.ensureBank(t.addr, t.sym, line);
    this.emit(`INCF ${t.sym}, F`, line);
    const lz = this.newLabel();
    this.emit('BTFSS STATUS, Z', line); // INCF đặt Z khi kết quả = 0 (tràn 0xFF->0x00)
    this.emit(`GOTO ${lz}`, line);
    this.ensureBank(t.addr + 1, t.sym, line);
    this.emit(`INCF ${t.sym}+1, F`, line);
    this.emitLabel(lz, line);
  }

  // Chép cả khối struct (lv.width byte) từ địa chỉ nguồn (temp 2 byte
  // srcAddr) sang đích lv. Dùng FSR lần lượt trỏ nguồn/đích, chép từng
  // byte qua 1 temp trung gian. srcAddr do caller cấp/free.
  copyStruct(lv, srcAddr, line) {
    const n = lv.width;
    const dstAddr = this.lvalueAddrTemp(lv, line);
    const tmp = this.allocTemp(1);
    for (let i = 0; i < n; i++) {
      this.setFsrFromTemp(srcAddr, line);
      this.emit('MOVF INDF, W', line);
      this.emitMovwf(tmp.addr, tmp.sym, 0, line);
      this.setFsrFromTemp(dstAddr, line);
      this.emitMovfW(tmp.addr, tmp.sym, 0, line);
      this.emit('MOVWF INDF', line);
      if (i < n - 1) {
        this.incTemp16(srcAddr, line);
        this.incTemp16(dstAddr, line);
      }
    }
    this.freeTemp(tmp.width);
    this.freeTemp(dstAddr.width);
  }

  // Lấp các byte cao của dst (từ src.width tới dstWidth-1) theo dấu của src.
  fillHigh(dstAddr, dstSym, src, dstWidth, line) {
    if (!src.signed) {
      for (let i = src.width; i < dstWidth; i++) this.emitClrf(dstAddr, dstSym, i, line);
      return;
    }
    const lz = this.newLabel();
    const ld = this.newLabel();
    this.ensureBank(src.addr + src.width - 1, src.sym, line);
    this.emit(`BTFSS ${this.ref(src.sym, src.width - 1)}, 7`, line);
    this.emit(`GOTO ${lz}`, line);
    this.emitMovlw(0xff, line);
    for (let i = src.width; i < dstWidth; i++) this.emitMovwf(dstAddr, dstSym, i, line);
    this.emit(`GOTO ${ld}`, line);
    this.emitLabel(lz, line);
    for (let i = src.width; i < dstWidth; i++) this.emitClrf(dstAddr, dstSym, i, line);
    this.emitLabel(ld, line);
  }

  // Đảo dấu 1 biến tạm tại chỗ (bù 1 + cộng 1, lan truyền mượn qua mọi
  // byte: 8-bit COMF + INCF; rộng hơn thì COMF hết rồi INCF byte thấp,
  // byte nào tràn về 0 (Z=1) thì INCF byte kế tiếp).
  negateTemp(t, line) {
    if (t.width === 1) {
      this.ensureBank(t.addr, t.sym, line);
      this.emit(`COMF ${t.sym}, F`, line);
      this.emit(`INCF ${t.sym}, F`, line);
      return;
    }
    for (let i = 0; i < t.width; i++) {
      this.ensureBank(t.addr + i, t.sym, line);
      this.emit(`COMF ${this.ref(t.sym, i)}, F`, line);
    }
    this.ensureBank(t.addr, t.sym, line);
    this.emit(`INCF ${t.sym}, F`, line);
    for (let i = 1; i < t.width; i++) {
      this.ensureBank(t.addr + i, t.sym, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`INCF ${this.ref(t.sym, i)}, F`, line);
    }
  }

  // =========================================================================
  // TRA CỨU BIẾN / LVALUE
  // =========================================================================
  lookupVar(name, line) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const v = this.scopes[i].get(name);
      if (v) return v;
    }
    if (name in REGISTERS) {
      return { name, addr: REGISTERS[name], sym: name, width: 1, signed: false, isSFR: true };
    }
    const bit = resolveBitName(name);
    if (bit) {
      return {
        name, addr: REGISTERS[bit.reg], sym: bit.reg, width: 1, signed: false,
        isBit: true, bitReg: bit.reg, bitRegAddr: REGISTERS[bit.reg], bit: bit.bit,
      };
    }
    if (/bits$/i.test(name)) {
      this.err(line, `${name} chỉ dùng với .tên bit (vd ${name}.RB0)`);
    } else {
      this.err(line, `chưa khai báo biến ${name}`);
    }
    return { name, addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false };
  }

  // Mô tả vế trái gán: {kind:'file'|'bit'|'index', ...}. Không tính toán
  // biểu thức chỉ số ở đây (để bên ghi/đọc tự tính khi cần).
  resolveLvalue(node) {
    if (!node) return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false };
    switch (node.kind) {
      case 'ident': {
        const v = this.lookupVar(node.name, node.line);
        if (v.isBit) return { kind: 'bit', reg: v.bitReg, regAddr: v.bitRegAddr, bit: v.bit, width: 1, signed: false, line: node.line };
        if (v.isArray) { this.err(node.line, 'không gán được cho mảng'); return { kind: 'file', addr: v.addr, sym: v.sym, width: v.width, signed: v.signed, line: node.line }; }
        // Biến struct: lvalue mang isStruct để genAssign chép cả khối.
        const isStructVar = v.type && (v.type.startsWith('struct:') || v.type.startsWith('union:')) && !v.isPointer;
        return { kind: 'file', addr: v.addr, sym: v.sym, width: v.width, signed: v.signed, isPointer: !!v.isPointer, elemWidth: v.elemWidth || 1, elemSigned: !!v.elemSigned, isStruct: !!isStructVar, structTag: isStructVar ? v.type : null, line: node.line };
      }
      case 'member': {
        // Bit SFR (PORTBbits.RB0): đường cũ.
        if (this.isSfrBitsName(node.baseName)) {
          if (node.arrow) { this.err(node.line, 'chưa hỗ trợ con trỏ'); return { kind: 'bit', reg: 'PORTB', regAddr: 0x06, bit: 0, width: 1, signed: false, line: node.line }; }
          const r = resolveMember(node.baseName, node.field);
          if (r.error) { this.err(node.line, r.error); return { kind: 'bit', reg: 'PORTB', regAddr: 0x06, bit: 0, width: 1, signed: false, line: node.line }; }
          if (r.kind === 'field') return { kind: 'field', reg: r.reg, regAddr: r.regAddr, start: r.start, fieldWidth: r.width, width: 1, signed: false, line: node.line };
          return { kind: 'bit', reg: r.reg, regAddr: r.regAddr, bit: r.bit, width: 1, signed: false, line: node.line };
        }
        // Thành viên struct/union.
        const resolved = this.resolveStructMemberAddr(node);
        if (resolved.error) {
          this.err(node.line, resolved.error);
          return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
        }
        return this.structMemberLvalue(resolved, node.line);
      }
      case 'index': {
        // Mảng nhiều chiều: làm phẳng chuỗi chỉ số thành 1 chỉ số tuyến
        // tính (row-major). Vd m[2][3] int, m[i][j] -> chỉ số i*3+j (tính
        // bằng phần tử), địa chỉ = đầu mảng + (i*3+j)*2. m[i] (1 chỉ số)
        // là 1 HÀNG: chỉ số tuyến tính i*3, kết quả là mảng (isArray) để
        // genExpr decay thành địa chỉ hàng thay vì đọc giá trị.
        const chain = [];
        let cur = node;
        while (cur && cur.kind === 'index') {
          chain.unshift(cur.index);
          cur = cur.base;
        }
        // cur là base: ident (biến mảng/con trỏ) hoặc biểu thức con trỏ.
        let dims = null;
        let elemWidth = 1;
        let elemSigned = false;
        let baseKind = null; // 'array' | 'pointer'
        let baseAddr = null;
        let baseSym = null;
        let ptrNode = null;
        let romVar = null; // varInfo của mảng const (đọc từ ROM, không có địa chỉ RAM)
        const badBase = () => {
          this.err(node.line, 'cơ số của [ ] không phải mảng hay con trỏ');
          return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
        };
        if (cur && cur.kind === 'ident') {
          const v = this.lookupVar(cur.name, cur.line);
          if (v.isArray) {
            dims = v.dims || [v.count || 1];
            elemWidth = v.elemWidth; elemSigned = v.elemSigned;
            baseKind = 'array'; baseAddr = v.addr; baseSym = v.sym;
            if (v.isRom) romVar = v;
          } else if (v.isPointer) {
            dims = v.dims || null;
            elemWidth = v.elemWidth; elemSigned = !!v.elemSigned;
            baseKind = 'pointer'; ptrNode = cur;
          } else {
            this.err(node.line, `${cur.name} không phải mảng hay con trỏ`);
            return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
          }
        } else if (cur) {
          const bt = this.typeOf(cur);
          if (bt.isPointer) {
            dims = bt.dims || null;
            elemWidth = bt.elemWidth || 1; elemSigned = !!bt.elemSigned;
            baseKind = 'pointer'; ptrNode = cur;
          } else {
            return badBase();
          }
        } else {
          return badBase();
        }
        const totalDims = dims ? dims.length : 0;
        if (dims && chain.length > totalDims) {
          this.err(node.line, 'quá nhiều chỉ số cho mảng');
          return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
        }
        if (!dims && chain.length > 1) {
          this.err(node.line, 'con trỏ chỉ có 1 chiều chỉ số');
          return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
        }
        // Chỉ số tuyến tính (tính bằng phần tử): i0*s0 + i1*s1 + ...,
        // s_k = tích các chiều sau k (vd dims [2,3]: s0=3, s1=1).
        let linear = null;
        for (let level = chain.length - 1; level >= 0; level--) {
          const stride = dims ? dims.slice(level + 1).reduce((a, b) => a * (b ?? 1), 1) : 1;
          let term = chain[level];
          if (stride !== 1) {
            term = { kind: 'binary', op: '*', left: term, right: { kind: 'num', value: stride, type: 'int', line: node.line }, line: node.line };
          }
          linear = linear
            ? { kind: 'binary', op: '+', left: term, right: linear, line: node.line }
            : term;
        }
        // Còn chiều chưa dùng hết -> kết quả là mảng con (hàng).
        const isSubArray = !!dims && chain.length < totalDims;
        const resultWidth = isSubArray
          ? dims.slice(chain.length).reduce((a, b) => a * (b ?? 1), 1) * elemWidth
          : elemWidth;
        // Phần tử là struct (không phải hàng mảng con): lvalue mang isStruct
        // để genAssign chép cả khối.
        const elemStructType = (cur && cur.kind === 'ident')
          ? (this.lookupVar(cur.name, cur.line).type || null)
          : (typeof this.typeOf(cur).structType === 'string' ? this.typeOf(cur).structType : null);
        const isElemStruct = !isSubArray && elemStructType
          && (elemStructType.startsWith('struct:') || elemStructType.startsWith('union:'));
        if (baseKind === 'array') {
          // Mảng const toàn cục: đọc từng phần tử từ bảng ROM (không có
          // địa chỉ RAM). Hàng của mảng nhiều chiều (chưa đủ chỉ số) thì
          // không đọc được vì hàng cũng không có địa chỉ.
          if (romVar) {
            if (isSubArray) {
              this.err(node.line, `không lấy hàng của mảng const ${romVar.name} (mảng const chỉ đọc từng phần tử, không có địa chỉ RAM)`);
              return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
            }
            return { kind: 'romindex', tableLabel: romVar.romTable, helperLabel: romVar.romHelper, elemWidth, elemSigned, width: resultWidth, signed: elemSigned, indexNode: linear, line: node.line, isArray: false };
          }
          return { kind: 'index', baseAddr, baseSym, elemWidth, elemSigned, width: resultWidth, signed: elemSigned, indexNode: linear, line: node.line, isArray: isSubArray, isStruct: !!isElemStruct, structTag: isElemStruct ? elemStructType : null };
        }
        return { kind: 'ptrindex', ptrNode, indexNode: linear, elemWidth, elemSigned, width: resultWidth, signed: elemSigned, line: node.line, isArray: isSubArray, isStruct: !!isElemStruct, structTag: isElemStruct ? elemStructType : null };
      }
      case 'unary':
        if (node.op === '*') {
          // *p: chỉ lưu node con trỏ, địa chỉ tính lúc đọc/ghi (để p thay
          // đổi giữa các lần dùng vẫn đúng).
          const pt = this.typeOf(node.expr);
          if (!pt.isPointer) {
            this.err(node.line, 'toán hạng của * không phải con trỏ');
            return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
          }
          return { kind: 'deref', ptrNode: node.expr, elemWidth: pt.elemWidth || 1, elemSigned: !!pt.elemSigned, width: pt.elemWidth || 1, signed: !!pt.elemSigned, line: node.line };
        }
        this.err(node.line, 'vế trái phép gán không hợp lệ');
        return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
      default:
        this.err(node.line, 'vế trái phép gán không hợp lệ');
        return { kind: 'file', addr: TEMP_BASE, sym: '__C_T0', width: 1, signed: false, line: node.line };
    }
  }

  // Tính địa chỉ hiệu dụng của a[i] vào 1 biến tạm 2 byte (đỉnh ngăn xếp),
  // trả temp đó. Bên gọi phải freeTemp(2) sau khi dùng xong.
  computeIndexAddr(lv, line) {
    const a = this.allocTemp(2);
    a.width = 2; a.signed = false;
    const idx = this.genExpr(lv.indexNode, 2, true);
    if (lv.elemWidth === 1) {
      this.copyValue(idx, a.addr, a.sym, 2, line);
    } else if (lv.elemWidth === 2) {
      // a = idx * 2 (dịch trái 1)
      this.copyValue(idx, a.addr, a.sym, 2, line);
      this.emit('BCF STATUS, C', line);
      this.ensureBank(a.addr, a.sym, line);
      this.emit(`RLF ${a.sym}, F`, line);
      this.ensureBank(a.addr + 1, a.sym, line);
      this.emit(`RLF ${a.sym}+1, F`, line);
    } else {
      // a = idx * elemWidth (dùng phép nhân 16-bit — phần tử struct rộng
      // 4/6/... byte, hoặc long 32-bit sau này).
      this.copyValue(idx, a.addr, a.sym, 2, line);
      const k = this.allocTemp(2);
      k.signed = false;
      this.setByte(k.addr, k.sym, 0, lv.elemWidth & 0xff, line);
      this.setByte(k.addr, k.sym, 1, (lv.elemWidth >> 8) & 0xff, line);
      this.computeBinary('*', a, k, line);
      this.freeTemp(k.width);
    }
    this.freeTemp(idx.width);
    // a += địa chỉ đầu mảng (cộng hằng 16-bit có nhớ)
    this.emitMovlw(lv.baseAddr & 0xff, line);
    this.ensureBank(a.addr, a.sym, line);
    this.emit(`ADDWF ${a.sym}, F`, line);
    this.ensureBank(a.addr + 1, a.sym, line);
    this.emitMovlw((lv.baseAddr >> 8) & 0xff, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit('ADDLW 1', line);
    this.emit(`ADDWF ${a.sym}+1, F`, line);
    return a;
  }

  // Tính địa chỉ hiệu dụng của lvalue dạng index/ptrindex vào 1 biến tạm
  // 2 byte (đỉnh ngăn xếp), trả temp đó. Bên gọi phải freeTemp(2) sau khi
  // dùng xong. Với 'ptrindex': t = giá trị con trỏ, idx = chỉ số (2 byte),
  // idx nhân elemWidth rồi cộng vào t. Chỉ free idx ở đây; temp t trả về
  // cho bên gọi (free t trong hàm này sẽ làm mất temp kết quả vì t nằm
  // dưới idx trên ngăn xếp tạm).
  computeEffAddr(lv, line) {
    if (lv.kind === 'index') return this.computeIndexAddr(lv, line);
    const t = this.genExpr(lv.ptrNode, 2, true);
    const idx = this.genExpr(lv.indexNode, 2, true);
    if (lv.elemWidth === 2) {
      // idx <<= 1 (phần tử int rộng 2 byte)
      this.emit('BCF STATUS, C', line);
      this.ensureBank(idx.addr, idx.sym, line);
      this.emit(`RLF ${idx.sym}, F`, line);
      this.ensureBank(idx.addr + 1, idx.sym, line);
      this.emit(`RLF ${idx.sym}+1, F`, line);
    } else if (lv.elemWidth > 2) {
      // idx *= elemWidth (phần tử struct rộng 4/6/... byte).
      const k = this.allocTemp(2);
      k.signed = false;
      this.setByte(k.addr, k.sym, 0, lv.elemWidth & 0xff, line);
      this.setByte(k.addr, k.sym, 1, (lv.elemWidth >> 8) & 0xff, line);
      this.computeBinary('*', idx, k, line);
      this.freeTemp(k.width);
    }
    // (elemWidth 1: idx giữ nguyên, không nhân)
    this.computeBinary('+', t, idx, line);
    this.freeTemp(idx.width);
    return t;
  }

  // Nạp FSR/IRP từ địa chỉ 16-bit trong temp a (a phải là đỉnh ngăn xếp).
  setFsrFromTemp(a, line) {
    this.emitMovfW(a.addr, a.sym, 0, line);
    this.emit('MOVWF FSR', line);
    this.emit('BCF STATUS, IRP', line);
    this.ensureBank(a.addr + 1, a.sym, line);
    this.emit(`BTFSC ${a.sym}+1, 0`, line);
    this.emit('BSF STATUS, IRP', line);
  }

  // Đọc lvalue vào biến tạm mới (độ rộng want). Trả temp.
  readLvalue(lv, want, line) {
    if (lv.kind === 'file') {
      const r = this.allocTemp(want);
      r.signed = lv.signed;
      this.copyValue({ addr: lv.addr, sym: lv.sym, width: lv.width, signed: lv.signed }, r.addr, r.sym, want, line);
      return r;
    }
    if (lv.kind === 'bit') {
      const r = this.allocTemp(want);
      r.signed = false;
      this.emitClrf(r.addr, r.sym, 0, line);
      for (let i = 1; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
      const ld = this.newLabel();
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`BTFSS ${lv.reg}, ${lv.bit}`, line);
      this.emit(`GOTO ${ld}`, line);
      this.emitMovlw(1, line);
      this.emitMovwf(r.addr, r.sym, 0, line);
      this.emitLabel(ld, line);
      return r;
    }
    if (lv.kind === 'field') {
      // Đọc trường nhiều bit: (REG >> start) & ((1<<fieldWidth)-1).
      const r = this.allocTemp(want);
      r.signed = false;
      const fieldMask = (((1 << lv.fieldWidth) - 1) << lv.start) & 0xff;
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`MOVF ${lv.reg}, W`, line);
      this.emit(`ANDLW ${hex2(fieldMask)}`, line);
      this.emitMovwf(r.addr, r.sym, 0, line);
      for (let i = 0; i < lv.start; i++) {
        this.emit('BCF STATUS, C', line);
        this.ensureBank(r.addr, r.sym, line);
        this.emit(`RRF ${r.sym}, F`, line);
      }
      for (let i = 1; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
      return r;
    }
    // deref (*p): đọc n byte của phần tử qua INDF. Kết quả r cấp phát
    // TRƯỚC, temp địa chỉ p nằm trên r nên free p xong r vẫn còn nguyên.
    if (lv.kind === 'deref') {
      const r = this.allocTemp(want);
      r.signed = lv.elemSigned;
      const p = this.genExpr(lv.ptrNode, 2, true);
      this.setFsrFromTemp(p, line);
      const n = Math.min(want, lv.elemWidth);
      for (let i = 0; i < n; i++) {
        this.emit('MOVF INDF, W', line);
        this.emitMovwf(r.addr, r.sym, i, line);
        if (i < n - 1) this.emit('INCF FSR, F', line);
      }
      if (want > lv.elemWidth) {
        // Lấp byte cao theo dấu của phần tử trỏ tới.
        const fill = { addr: r.addr, sym: r.sym, width: lv.elemWidth, signed: lv.elemSigned };
        this.fillHigh(r.addr, r.sym, fill, want, line);
      }
      this.freeTemp(p.width);
      return r;
    }
    // romindex (mảng const toàn cục): đọc từng byte qua helper
    // __C_ROM_<tên> — W = chỉ số phần tử (byte thấp), __C_RF = số byte
    // trong phần tử (0=thấp, 1=cao); helper nhảy vào bảng RETLW và trả
    // byte trong W. Chỉ số tính 1 lần vào temp rồi dùng lại cho cả 2 byte.
    if (lv.kind === 'romindex') {
      const r = this.allocTemp(want);
      r.signed = lv.elemSigned;
      const idx = this.genExpr(lv.indexNode, 2, true);
      const rf = HELPER.__C_RF;
      const n = Math.min(want, lv.elemWidth);
      for (let i = 0; i < n; i++) {
        this.emitMovlw(i, line);
        this.emitMovwf(rf.addr, rf.name, 0, line);
        this.emitMovfW(idx.addr, idx.sym, 0, line);
        this.emit(`CALL ${lv.helperLabel}`, line);
        this.curBank = -1; // sau CALL, bank là không biết (quy ước chung)
        this.emitMovwf(r.addr, r.sym, i, line);
      }
      if (want > lv.elemWidth) {
        // Lấp byte cao theo dấu của phần tử.
        const fill = { addr: r.addr, sym: r.sym, width: lv.elemWidth, signed: lv.elemSigned };
        this.fillHigh(r.addr, r.sym, fill, want, line);
      }
      this.freeTemp(idx.width);
      return r;
    }
    // index / ptrindex: đọc qua INDF, địa chỉ tính bằng computeEffAddr.
    const r = this.allocTemp(want);
    r.signed = lv.elemSigned;
    const a = this.computeEffAddr(lv, line);
    this.setFsrFromTemp(a, line);
    const n = Math.min(want, lv.elemWidth);
    for (let i = 0; i < n; i++) {
      this.emit('MOVF INDF, W', line);
      this.emitMovwf(r.addr, r.sym, i, line);
      if (i < n - 1) this.emit('INCF FSR, F', line);
    }
    if (want > lv.elemWidth) {
      // Lấp byte cao theo dấu của phần tử.
      const fill = { addr: r.addr, sym: r.sym, width: lv.elemWidth, signed: lv.elemSigned };
      this.fillHigh(r.addr, r.sym, fill, want, line);
    }
    this.freeTemp(a.width);
    return r;
  }

  // Ghi biến tạm v vào lvalue.
  storeLvalue(lv, v, line) {
    // Gán cho mảng (kể cả hàng của mảng nhiều chiều) là sai trong C.
    if (lv.isArray) {
      this.err(line, 'không gán được cho mảng');
      return;
    }
    // Ghi phần tử mảng const: giá trị nằm trong ROM, không ghi được.
    if (lv.kind === 'romindex') {
      this.err(line, 'không gán được cho phần tử mảng const (mảng const chỉ đọc, giá trị nằm trong ROM)');
      return;
    }
    if (lv.kind === 'file') {
      this.copyValue(v, lv.addr, lv.sym, lv.width, line);
      if (lv.sym === 'STATUS') this.curBank = -1; // ghi STATUS đổi RP0/RP1
      return;
    }
    if (lv.kind === 'bit') {
      // Ghi bit = (v != 0) ? 1 : 0 — kiểm tra TOÀN BỘ giá trị (v=256 vẫn là 1).
      const lclear = this.newLabel();
      const ldone = this.newLabel();
      this.emitMovfW(v.addr, v.sym, 0, line);
      for (let i = 1; i < v.width; i++) {
        this.ensureBank(v.addr + i, v.sym, line);
        this.emit(`IORWF ${this.ref(v.sym, i)}, W`, line);
      }
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lclear}`, line);
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`BSF ${lv.reg}, ${lv.bit}`, line);
      this.emit(`GOTO ${ldone}`, line);
      this.emitLabel(lclear, line);
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`BCF ${lv.reg}, ${lv.bit}`, line);
      this.emitLabel(ldone, line);
      if (lv.reg === 'STATUS') this.curBank = -1; // BSF/BCF RP0/RP1 đổi bank
      return;
    }
    if (lv.kind === 'field') {
      // Gán trường nhiều bit (read-modify-write):
      // REG = (REG & ~fieldMask) | ((v & valMask) << start).
      // Giá trị vượt độ rộng thì cắt theo độ rộng (như XC8 thật): PS=8 -> 0.
      const valMask = (1 << lv.fieldWidth) - 1;
      const fieldMask = (valMask << lv.start) & 0xff;
      const ft = this.allocTemp(1);
      ft.signed = false;
      this.emitMovfW(v.addr, v.sym, 0, line); // W = byte thấp của v
      this.emit(`ANDLW ${hex2(valMask)}`, line);
      this.emitMovwf(ft.addr, ft.sym, 0, line);
      for (let i = 0; i < lv.start; i++) {
        this.emit('BCF STATUS, C', line);
        this.ensureBank(ft.addr, ft.sym, line);
        this.emit(`RLF ${ft.sym}, F`, line);
      }
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`MOVF ${lv.reg}, W`, line);
      this.emit(`ANDLW ${hex2(~fieldMask & 0xff)}`, line);
      this.ensureBank(ft.addr, ft.sym, line);
      this.emit(`IORWF ${ft.sym}, W`, line);
      this.ensureBank(lv.regAddr, lv.reg, line);
      this.emit(`MOVWF ${lv.reg}`, line);
      this.freeTemp(ft.width);
      if (lv.reg === 'STATUS') this.curBank = -1; // ghi RP đổi bank
      return;
    }
    // deref (*p): ghi từng byte của v vào INDF. v đã tính TRƯỚC khi
    // storeLvalue được gọi nên p nằm trên v trong ngăn xếp tạm — đúng
    // kỷ luật (p là đỉnh khi setFsrFromTemp).
    if (lv.kind === 'deref') {
      const p = this.genExpr(lv.ptrNode, 2, true);
      this.setFsrFromTemp(p, line);
      for (let i = 0; i < lv.elemWidth; i++) {
        this.emitMovfW(v.addr, v.sym, i, line);
        this.emit('MOVWF INDF', line);
        if (i < lv.elemWidth - 1) this.emit('INCF FSR, F', line);
      }
      this.freeTemp(p.width);
      return;
    }
    // index / ptrindex: chép v vào 1 temp đúng độ rộng phần tử rồi ghi qua INDF.
    const t = this.allocTemp(lv.elemWidth);
    t.signed = v.signed;
    this.copyValue(v, t.addr, t.sym, lv.elemWidth, line);
    const a = this.computeEffAddr(lv, line);
    this.setFsrFromTemp(a, line);
    for (let i = 0; i < lv.elemWidth; i++) {
      this.emitMovfW(t.addr, t.sym, i, line);
      this.emit('MOVWF INDF', line);
      if (i < lv.elemWidth - 1) this.emit('INCF FSR, F', line);
    }
    this.freeTemp(a.width);
    this.freeTemp(t.width);
  }

  // =========================================================================
  // KIỂU CỦA BIỂU THỨC (độ rộng tự nhiên theo byte, có dấu không, con trỏ?)
  // typeOf trả {width, signed, isPointer, elemWidth, elemSigned}:
  //   - con trỏ (kể cả mảng đã decay): width 2, signed false, isPointer
  //     true, elemWidth/elemSigned là kiểu phần tử trỏ tới.
  //   - số nguyên: width theo byte, signed theo luật thăng cấp C.
  // naturalWidth/signedOf chỉ là vỏ bọc để code cũ không đổi hành vi với
  // mọi node không phải con trỏ.
  // =========================================================================
  typeOf(node) {
    const ptr = (elemWidth, elemSigned) => ({
      width: 2, signed: false, isPointer: true,
      elemWidth: elemWidth || 1, elemSigned: !!elemSigned,
    });
    const plain = (width, signed) => ({
      width, signed: !!signed, isPointer: false,
      elemWidth: width, elemSigned: !!signed,
    });
    if (!node) return plain(1, false);
    switch (node.kind) {
      case 'num': {
        // Kiểu literal theo numLiteralType (frontend): char -> 1 byte,
        // long/ulong -> 4 byte, còn lại 2 byte. ulong/uint không dấu.
        const w = node.type === 'char' ? 1 : (node.type === 'long' || node.type === 'ulong' ? 4 : 2);
        return plain(w, node.type !== 'uint' && node.type !== 'ulong');
      }
      case 'str': return ptr(1, false); // chuỗi literal decay thành char*
      case 'ident': {
        const v = this.lookupVar(node.name, node.line);
        if (v.isBit || v.isSFR) return plain(1, false);
        // Kiểu struct/union (nếu có) được mang theo để truy cập thành viên
        // (. / ->), gán struct và truyền struct biết được kiểu.
        const isStructType = v.type && (v.type.startsWith('struct:') || v.type.startsWith('union:'));
        if (v.isPointer) {
          const r = ptr(v.elemWidth, v.elemSigned);
          if (isStructType) r.structType = v.type;
          return r;
        }
        if (v.isArray) {
          const r = ptr(v.elemWidth, v.elemSigned); // mảng decay
          if (isStructType) r.structType = v.type;
          return r;
        }
        const r = plain(v.width, v.signed);
        if (isStructType) { r.isStruct = true; r.structType = v.type; }
        return r;
      }
      case 'member': {
        // PORTBbits.RB0: base là tên *bits có sẵn (không phải biến khai
        // báo) -> bit SFR, kiểu số 1 byte. Thành viên struct: kiểu của
        // trường (số / con trỏ / struct lồng / mảng -> con trỏ).
        if (this.isSfrBitsName(node.baseName)) return plain(1, false);
        const resolved = this.resolveStructMemberAddr(node);
        if (resolved.error) return plain(1, false);
        const f = resolved.field;
        if (f.isPointer) {
          const r = ptr(f.elemWidth, f.elemSigned);
          if (f.type && (f.type.startsWith('struct:') || f.type.startsWith('union:'))) r.structType = f.type;
          return r;
        }
        if (f.isArray) {
          const r = ptr(f.elemWidth, f.elemSigned); // mảng thành viên decay
          if (f.type && (f.type.startsWith('struct:') || f.type.startsWith('union:'))) r.structType = f.type;
          if (f.dims) r.dims = f.dims;
          return r;
        }
        const r = plain(f.width, f.elemSigned);
        if (f.type && (f.type.startsWith('struct:') || f.type.startsWith('union:'))) {
          r.isStruct = true; r.structType = f.type;
        }
        return r;
      }
      case 'index': {
        // m[i]: nếu còn chiều (dims.length > 1) thì kết quả là hàng (mảng
        // con) — decay thành con trỏ tới phần tử đầu của hàng, kèm dims còn
        // lại để chỉ số tiếp theo tính đúng bước nhảy. Hết chiều thì là
        // phần tử (số).
        const rowPtr = (elemWidth, elemSigned, dims) => ({
          width: 2, signed: false, isPointer: true,
          elemWidth: elemWidth || 1, elemSigned: !!elemSigned, dims,
        });
        const withStruct = (r, structType) => {
          if (structType && (structType.startsWith('struct:') || structType.startsWith('union:'))) r.structType = structType;
          return r;
        };
        const b = node.base;
        if (b && b.kind === 'ident') {
          const v = this.lookupVar(b.name, b.line);
          if (v.isArray) {
            if (v.dims && v.dims.length > 1) return withStruct(rowPtr(v.elemWidth, v.elemSigned, v.dims.slice(1)), v.type);
            const r = plain(v.elemWidth, v.elemSigned);
            if (v.type && (v.type.startsWith('struct:') || v.type.startsWith('union:'))) { r.isStruct = true; r.structType = v.type; }
            return r;
          }
          if (v.isPointer) {
            if (v.dims && v.dims.length > 1) return withStruct(rowPtr(v.elemWidth, v.elemSigned, v.dims.slice(1)), v.type);
            const r = plain(v.elemWidth, v.elemSigned);
            if (v.type && (v.type.startsWith('struct:') || v.type.startsWith('union:'))) { r.isStruct = true; r.structType = v.type; }
            return r;
          }
        } else if (b) {
          const bt = this.typeOf(b);
          if (bt.isPointer) {
            if (bt.dims && bt.dims.length > 1) return withStruct(rowPtr(bt.elemWidth, bt.elemSigned, bt.dims.slice(1)), bt.structType);
            const r = plain(bt.elemWidth, bt.elemSigned);
            if (bt.structType) { r.isStruct = true; r.structType = bt.structType; }
            return r;
          }
        }
        return plain(1, false);
      }
      case 'binary': {
        if (['&&', '||', '<', '>', '<=', '>=', '==', '!='].includes(node.op)) {
          return plain(1, false);
        }
        const lt = this.typeOf(node.left);
        const rt = this.typeOf(node.right);
        if (node.op === '+' || node.op === '-') {
          if (lt.isPointer && rt.isPointer) {
            // p - q: hiệu số phần tử (int có dấu); p + q vô nghĩa.
            if (node.op === '-') return plain(2, true);
            return plain(2, false);
          }
          if (lt.isPointer) return ptr(lt.elemWidth, lt.elemSigned);
          if (rt.isPointer) return ptr(rt.elemWidth, rt.elemSigned);
        }
        return plain(Math.max(lt.width, rt.width), lt.signed && rt.signed);
      }
      case 'unary': {
        if (node.op === '!') return plain(1, false);
        if (node.op === 'cast') {
          if (node.pointer) return ptr(this.typeWidth(node.castType), this.typeSigned(node.castType));
          if (node.castType === 'void') return plain(1, false);
          return plain(this.typeWidth(node.castType), this.typeSigned(node.castType));
        }
        if (node.op === '*') {
          // *p: kiểu phần tử trỏ tới.
          const t = this.typeOf(node.expr);
          return plain(t.elemWidth || 1, t.elemSigned);
        }
        if (node.op === '&') {
          // &x: kiểu phần tử là kiểu của x (mảng -> phần tử mảng,
          // *p -> pointee, biến thường -> chính kiểu biến).
          const e = node.expr;
          if (e && e.kind === 'ident') {
            const v = this.lookupVar(e.name, e.line);
            if (v.isArray || v.isPointer) return ptr(v.elemWidth, v.elemSigned);
            return ptr(v.width, v.signed);
          }
          const t = this.typeOf(node.expr);
          return ptr(t.isPointer ? t.elemWidth : t.width, t.isPointer ? t.elemSigned : t.signed);
        }
        // '++'/'--'/'-'/'+'/'~': cùng kiểu với toán hạng.
        return this.typeOf(node.expr);
      }
      case 'assign': return this.typeOf(node.target);
      case 'call': {
        if (node.name === '__delay_ms' || node.name === '__delay_us') return plain(1, false);
        if (node.name === 'strlen') return plain(2, false); // size_t 16-bit
        if (node.name === 'strcmp') return plain(2, true); // int có dấu
        if (node.name === 'memset' || node.name === 'memcpy'
          || node.name === 'strcpy' || node.name === 'strcat') return ptr(1, false);
        const fn = this.funcs.get(node.name);
        if (!fn) return plain(1, false);
        if (fn.retIsPointer) return ptr(fn.retElemWidth, fn.retElemSigned);
        return plain(fn.retWidth || 1, fn.retSigned);
      }
      case 'sizeof': return plain(2, false); // sizeof trả size_t (16-bit)
      case 'comma': return this.typeOf(node.right); // (a, b) có kiểu của b
      case 'ternary': {
        const tt = this.typeOf(node.then);
        const et = this.typeOf(node.else);
        if (tt.isPointer) return ptr(tt.elemWidth, tt.elemSigned);
        if (et.isPointer) return ptr(et.elemWidth, et.elemSigned);
        return plain(Math.max(tt.width, et.width), tt.signed && et.signed);
      }
      default: return plain(1, false);
    }
  }

  naturalWidth(node) {
    return this.typeOf(node).width;
  }

  signedOf(node) {
    return this.typeOf(node).signed;
  }

  // Kích thước theo byte của toán hạng sizeof (tính lúc biên dịch).
  // Trả null nếu không tính được (vd sizeof biến chưa khai báo — nhưng
  // trường hợp đó lookupVar đã báo lỗi; sizeof trên bit/SFR cũng null).
  //   sizeof(kiểu)      -> độ rộng kiểu (con trỏ -> 2)
  //   sizeof(mảng)      -> elemWidth * số phần tử (KHÔNG decay thành 2)
  //   sizeof(con trỏ)   -> 2
  //   sizeof("abc")     -> 4 (kể cả '\0')
  //   sizeof(biểu thức) -> độ rộng kiểu của biểu thức (typeOf)
  sizeofValue(node) {
    if (!node || node.kind !== 'sizeof') return null;
    if (node.sizeofType) {
      if (node.pointer) return 2;
      const w = { void: 1, char: 1, uchar: 1, int: 2, uint: 2, long: 4, ulong: 4 }[node.sizeofType];
      if (w !== undefined) {
        // sizeof(kiểu mảng qua typedef): vd typedef int Arr[10]; sizeof(Arr)
        return node.arraySize ? w * node.arraySize : w;
      }
      // sizeof(struct/union): tra bảng struct.
      if (typeof node.sizeofType === 'string'
        && (node.sizeofType.startsWith('struct:') || node.sizeofType.startsWith('union:'))) {
        const sz = this.typeWidth(node.sizeofType);
        return node.arraySize ? sz * node.arraySize : sz;
      }
      return null;
    }
    const e = node.expr;
    if (!e) return null;
    if (e.kind === 'str') return e.value.length + 1;
    if (e.kind === 'ident') {
      const v = this.lookupVar(e.name, e.line);
      if (!v || v.isBit || v.isSFR) return null;
      if (v.isArray) return v.elemWidth * v.count;
      if (v.isPointer) return 2;
      return v.width;
    }
    if (e.kind === 'unary' && e.op === '&') return 2; // sizeof(&x): con trỏ
    return this.typeOf(e).width;
  }

  // Đổi độ rộng của biến tạm đang ở đỉnh ngăn xếp (lấp byte cao theo dấu
  // khi mở rộng, cắt khi thu hẹp). temp PHẢI là biến tạm vừa cấp phát gần nhất.
  adjustTempWidth(t, want, line) {
    if (t.width === want) return;
    if (t.width < want) {
      this.fillHigh(t.addr, t.sym, { addr: t.addr, sym: t.sym, width: t.width, signed: t.signed }, want, line);
    }
    this.resizeTopTemp(t, want);
  }

  dummyTemp(want) {
    return { addr: TEMP_BASE, sym: '__C_T0', width: want, signed: false };
  }

  // =========================================================================
  // BIỂU THỨC: genExpr(node, wantBytes, valueUsed) -> temp {addr, sym, width, signed}
  // Luôn trả về temp ĐÚNG độ rộng want (1 hoặc 2 byte). Bên gọi freeTemp().
  // =========================================================================
  genExpr(node, want, valueUsed = true) {
    if (!node) return this.dummyTemp(want);
    const line = node.line;
    switch (node.kind) {
      case 'num': {
        const r = this.allocTemp(want);
        r.signed = node.type !== 'uint' && node.type !== 'ulong';
        const v = node.value;
        // Nạp từng byte (chia 256^k, lấy dư — đúng cả với số âm (bù 2)
        // và số > 32-bit? không: literal long tối đa 0xFFFFFFFF).
        for (let i = 0; i < want; i++) {
          this.setByte(r.addr, r.sym, i, Math.floor(v / (256 ** i)) % 256, line);
        }
        return r;
      }
      case 'sizeof': {
        // sizeof là hằng số lúc biên dịch (xem sizeofValue): nạp trực tiếp.
        const sz = this.sizeofValue(node);
        if (sz === null) { this.err(line, 'không tính được sizeof'); return this.dummyTemp(want); }
        const r = this.allocTemp(want);
        r.signed = false;
        for (let i = 0; i < want; i++) {
          this.setByte(r.addr, r.sym, i, Math.floor(sz / (256 ** i)) % 256, line);
        }
        return r;
      }
      case 'str': {
        // Chuỗi literal làm giá trị: decay thành con trỏ tới vùng nhớ tạm
        // đã cấp ở prepass (collectStrLiterals) và ghi nội dung lúc khởi
        // động. Trả địa chỉ 16-bit như mảng decay.
        const slot = this.strLiterals.get(node.value);
        if (!slot) { this.err(line, 'chuỗi không rõ'); return this.dummyTemp(want); }
        const r = this.allocTemp(2);
        r.signed = false;
        this.setByte(r.addr, r.sym, 0, slot.addr & 0xff, line);
        this.setByte(r.addr, r.sym, 1, (slot.addr >> 8) & 0xff, line);
        this.adjustTempWidth(r, want, line);
        return r;
      }
      case 'ident': {
        const v = this.lookupVar(node.name, line);
        if (v.isArray) {
          // Mảng const toàn cục nằm trong ROM: không có địa chỉ RAM nên
          // không decay thành con trỏ được (không truyền cả mảng vào
          // hàm, không lấy địa chỉ) — chỉ đọc từng phần tử w[i].
          if (v.isRom) {
            this.err(line, `mảng const ${node.name} không có địa chỉ RAM (chỉ đọc từng phần tử ${node.name}[i], không truyền cả mảng vào hàm hay lấy địa chỉ)`);
            return this.dummyTemp(want);
          }
          // Mảng decay thành con trỏ tới phần tử đầu: địa chỉ hằng 2 byte.
          const r = this.allocTemp(2);
          r.signed = false;
          this.setByte(r.addr, r.sym, 0, v.addr & 0xff, line);
          this.setByte(r.addr, r.sym, 1, (v.addr >> 8) & 0xff, line);
          this.adjustTempWidth(r, want, line);
          return r;
        }
        if (v.isBit) {
          const lv = { kind: 'bit', reg: v.bitReg, regAddr: v.bitRegAddr, bit: v.bit, width: 1, signed: false, line };
          return this.readLvalue(lv, want, line);
        }
        // Biến struct: "giá trị" là ĐỊA CHỈ của struct (2 byte) để gán /
        // truyền được cả khối (như mảng decay). Không mở rộng theo want
        // (want ở đây là kích thước struct, không phải độ rộng địa chỉ).
        if (v.type && (v.type.startsWith('struct:') || v.type.startsWith('union:')) && !v.isPointer) {
          const r = this.allocTemp(2);
          r.signed = false;
          this.setByte(r.addr, r.sym, 0, v.addr & 0xff, line);
          this.setByte(r.addr, r.sym, 1, (v.addr >> 8) & 0xff, line);
          return r;
        }
        const r = this.allocTemp(want);
        r.signed = !!v.signed;
        this.copyValue({ addr: v.addr, sym: v.sym, width: v.width, signed: !!v.signed }, r.addr, r.sym, want, line);
        return r;
      }
      case 'member': {
        // Bit SFR (PORTBbits.RB0): đường cũ.
        if (this.isSfrBitsName(node.baseName)) {
          if (node.arrow) { this.err(line, 'chưa hỗ trợ con trỏ'); return this.dummyTemp(want); }
          const m = resolveMember(node.baseName, node.field);
          if (m.error) { this.err(line, m.error); return this.dummyTemp(want); }
          if (m.kind === 'field') {
            const lv = { kind: 'field', reg: m.reg, regAddr: m.regAddr, start: m.start, fieldWidth: m.width, width: 1, signed: false, line };
            return this.readLvalue(lv, want, line);
          }
          const lv = { kind: 'bit', reg: m.reg, regAddr: m.regAddr, bit: m.bit, width: 1, signed: false, line };
          return this.readLvalue(lv, want, line);
        }
        // Thành viên struct/union.
        const resolved = this.resolveStructMemberAddr(node);
        if (resolved.error) { this.err(line, resolved.error); return this.dummyTemp(want); }
        const f = resolved.field;
        // Trường là struct lồng hoặc mảng: decay thành ĐỊA CHỈ (con trỏ)
        // để gán/truyền được cả khối (như mảng decay).
        if ((f.type && (f.type.startsWith('struct:') || f.type.startsWith('union:'))) || f.isArray) {
          const a = this.computeMemberAddr(resolved, line);
          a.signed = false;
          this.adjustTempWidth(a, want, line);
          return a;
        }
        const lv = this.structMemberLvalue(resolved, line);
        return this.readLvalue(lv, want, line);
      }
      case 'index': {
        const lv = this.resolveLvalue(node);
        if (lv.kind !== 'index' && lv.kind !== 'ptrindex' && lv.kind !== 'romindex') return this.dummyTemp(want);
        // Kết quả là mảng con (hàng của mảng nhiều chiều, vd m[i] với
        // m[2][3]): decay thành địa chỉ hàng (con trỏ), không đọc giá trị.
        if (lv.isArray) {
          const a = this.computeEffAddr(lv, line);
          a.signed = false;
          this.adjustTempWidth(a, want, line);
          return a;
        }
        return this.readLvalue(lv, want, line);
      }
      case 'binary': {
        if (['&&', '||', '<', '>', '<=', '>=', '==', '!='].includes(node.op)) {
          const r = this.allocTemp(want);
          r.signed = false;
          for (let i = 0; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
          const lset = this.newLabel();
          const lend = this.newLabel();
          this.genCond(node, lset, lend);
          this.emitLabel(lset, line);
          this.emitMovlw(1, line);
          this.emitMovwf(r.addr, r.sym, 0, line);
          this.emitLabel(lend, line);
          return r;
        }
        // Số học / bit / dịch: tính tại chỗ vào toán hạng trái.
        // Con trỏ: p + n / p - n (n đếm theo phần tử), p - q (hiệu số
        // phần tử). So sánh con trỏ đã xử lý ở nhánh quan hệ phía trên
        // (genCond/compareBranch tính đủ 16-bit nhờ typeOf).
        const lt = this.typeOf(node.left);
        const rt = this.typeOf(node.right);
        if ((node.op === '+' || node.op === '-') && (lt.isPointer || rt.isPointer)) {
          if (lt.isPointer && rt.isPointer) {
            if (node.op === '-') {
              // p - q: trừ 16-bit rồi chia cho elemWidth. elemWidth là lũy
              // thừa của 2 (1/2/4) thì dịch phải số học; còn lại (phần tử
              // struct rộng 3/5/6 byte...) thì chia thật bằng __C_DIV16.
              const a = this.genExpr(node.left, 2, true);
              const b = this.genExpr(node.right, 2, true);
              this.computeBinary('-', a, b, line);
              this.freeTemp(b.width);
              const ew = lt.elemWidth || 1;
              if (ew === 2 || ew === 4) {
                const shifts = ew === 2 ? 1 : 2;
                for (let s = 0; s < shifts; s++) {
                  this.emit('BCF STATUS, C', line);
                  this.ensureBank(a.addr + 1, a.sym, line);
                  this.emit(`BTFSC ${a.sym}+1, 7`, line);
                  this.emit('BSF STATUS, C', line);
                  this.ensureBank(a.addr + 1, a.sym, line);
                  this.emit(`RRF ${a.sym}+1, F`, line);
                  this.ensureBank(a.addr, a.sym, line);
                  this.emit(`RRF ${a.sym}, F`, line);
                }
              } else if (ew !== 1) {
                const k = this.allocTemp(2);
                k.signed = true;
                this.setByte(k.addr, k.sym, 0, ew & 0xff, line);
                this.setByte(k.addr, k.sym, 1, (ew >> 8) & 0xff, line);
                a.signed = true;
                this.computeBinary('/', a, k, line);
                this.freeTemp(k.width);
              }
              a.signed = true;
              this.adjustTempWidth(a, want, line);
              return a;
            }
            // p + q vô nghĩa trong C: rơi xuống đường số học thường.
          } else if (lt.isPointer || node.op === '+') {
            // p + n, p - n, n + p: n nhân elemWidth rồi cộng/trừ 16-bit.
            const ptrIsLeft = lt.isPointer;
            const elemW = (ptrIsLeft ? lt : rt).elemWidth || 1;
            const a = this.genExpr(ptrIsLeft ? node.left : node.right, 2, true);
            const b = this.genExpr(ptrIsLeft ? node.right : node.left, 2, true);
            if (elemW === 2 || elemW === 4) {
              // b *= elemW (dịch trái 1 hoặc 2 bit)
              const shifts = elemW === 2 ? 1 : 2;
              for (let s = 0; s < shifts; s++) {
                this.emit('BCF STATUS, C', line);
                this.ensureBank(b.addr, b.sym, line);
                this.emit(`RLF ${b.sym}, F`, line);
                this.ensureBank(b.addr + 1, b.sym, line);
                this.emit(`RLF ${b.sym}+1, F`, line);
              }
            } else if (elemW !== 1) {
              // Phần tử struct rộng 3/5/6 byte...: nhân thật bằng __C_MUL16.
              const k = this.allocTemp(2);
              k.signed = false;
              this.setByte(k.addr, k.sym, 0, elemW & 0xff, line);
              this.setByte(k.addr, k.sym, 1, (elemW >> 8) & 0xff, line);
              this.computeBinary('*', b, k, line);
              this.freeTemp(k.width);
            }
            this.computeBinary(node.op, a, b, line);
            this.freeTemp(b.width);
            a.signed = false;
            this.adjustTempWidth(a, want, line);
            return a;
          }
          // n - p vô nghĩa: rơi xuống đường số học thường.
        }
        let cw = want;
        // Chia/mod: tính ở độ rộng lớn nhất giữa đích và 2 toán hạng
        // (tối thiểu 16-bit theo thăng cấp C) — vd `int x = 100000L / 7`
        // phải chia 32-bit rồi mới cắt về int, chia 16-bit sẽ sai.
        if (node.op === '/' || node.op === '%') {
          cw = Math.max(want, 2, this.naturalWidth(node.left), this.naturalWidth(node.right));
        } else if (node.op === '>>') cw = Math.max(want, this.naturalWidth(node.left));
        const a = this.genExpr(node.left, cw, true);
        const b = this.genExpr(node.right, cw, true);
        a.signed = this.signedOf(node.left);
        b.signed = this.signedOf(node.right);
        this.computeBinary(node.op, a, b, line);
        this.freeTemp(b.width);
        a.signed = this.signedOf(node);
        this.adjustTempWidth(a, want, line);
        return a;
      }
      case 'unary': {
        if (node.op === '*') {
          // *p: đọc phần tử qua INDF (FSR/IRP). Lưu ý giới hạn CPU:
          // p trỏ vào SFR (địa chỉ < 0x20) thì đọc trả 0 (pic16.js).
          const pt = this.typeOf(node.expr);
          if (!pt.isPointer) {
            this.err(line, 'toán hạng của * không phải con trỏ');
            return this.dummyTemp(want);
          }
          const ew = pt.elemWidth || 1;
          if (!valueUsed) {
            const p0 = this.genExpr(node.expr, 2, true);
            this.freeTemp(p0.width);
            const r0 = this.allocTemp(want);
            r0.signed = false;
            for (let i = 0; i < want; i++) this.emitClrf(r0.addr, r0.sym, i, line);
            return r0;
          }
          // Kết quả r cấp phát TRƯỚC, temp địa chỉ p nằm trên r: free p
          // xong r vẫn còn nguyên (đừng cấp p trước r — temp sau sẽ
          // cấp chồng lên r và ghi đè giá trị vừa đọc).
          const r = this.allocTemp(want);
          r.signed = !!pt.elemSigned;
          const p = this.genExpr(node.expr, 2, true);
          this.setFsrFromTemp(p, line);
          const n = Math.min(want, ew);
          for (let i = 0; i < n; i++) {
            this.emit('MOVF INDF, W', line);
            this.emitMovwf(r.addr, r.sym, i, line);
            if (i < n - 1) this.emit('INCF FSR, F', line);
          }
          if (want > ew) {
            const fill = { addr: r.addr, sym: r.sym, width: ew, signed: !!pt.elemSigned };
            this.fillHigh(r.addr, r.sym, fill, want, line);
          }
          this.freeTemp(p.width);
          return r;
        }
        if (node.op === '&') {
          // &x: địa chỉ hằng 2 byte; &a[i]/&p[i]: địa chỉ hiệu dụng;
          // &*p: chính giá trị con trỏ. &bit -> lỗi; &SFR cho phép
          // (trả số địa chỉ, dù *p trỏ SFR không chạy được trên CPU).
          const e = node.expr;
          if (e.kind === 'unary' && e.op === '*') {
            const t = this.genExpr(e.expr, 2, true);
            t.signed = false;
            this.adjustTempWidth(t, want, line);
            return t;
          }
          if (e.kind === 'member') {
            this.err(line, 'không lấy địa chỉ của bit');
            return this.dummyTemp(want);
          }
          if (e.kind === 'index') {
            const lv = this.resolveLvalue(e);
            if (lv.kind === 'romindex') {
              this.err(line, 'không lấy địa chỉ của phần tử mảng const (giá trị nằm trong ROM, không có địa chỉ RAM)');
              return this.dummyTemp(want);
            }
            if (lv.kind !== 'index' && lv.kind !== 'ptrindex') return this.dummyTemp(want);
            const a = this.computeEffAddr(lv, line);
            a.signed = false;
            this.adjustTempWidth(a, want, line);
            return a;
          }
          if (e.kind === 'ident') {
            const v = this.lookupVar(e.name, e.line);
            if (v.isBit) {
              this.err(line, 'không lấy địa chỉ của bit');
              return this.dummyTemp(want);
            }
            if (v.isRom) {
              this.err(line, `không lấy địa chỉ của mảng const ${e.name} (giá trị nằm trong ROM, không có địa chỉ RAM)`);
              return this.dummyTemp(want);
            }
            const a = this.allocTemp(2);
            a.signed = false;
            this.setByte(a.addr, a.sym, 0, v.addr & 0xff, line);
            this.setByte(a.addr, a.sym, 1, (v.addr >> 8) & 0xff, line);
            this.adjustTempWidth(a, want, line);
            return a;
          }
          this.err(line, 'không lấy được địa chỉ của biểu thức này');
          return this.dummyTemp(want);
        }
        if (node.op === 'cast') {
          if (node.pointer) {
            // Ép kiểu tới con trỏ: no-op, chỉ đổi kiểu (giữ nguyên 2 byte).
            const t = this.genExpr(node.expr, 2, true);
            t.signed = false;
            this.adjustTempWidth(t, want, line);
            return t;
          }
          if (node.castType === 'void') {
            const t = this.genExpr(node.expr, 1, false);
            this.freeTemp(t.width);
            const r = this.allocTemp(want);
            r.signed = false;
            for (let i = 0; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
            return r;
          }
          const cw = this.typeWidth(node.castType);
          const t = this.genExpr(node.expr, cw, true);
          t.signed = this.typeSigned(node.castType);
          this.adjustTempWidth(t, want, line);
          return t;
        }
        if (node.op === '++' || node.op === '--') {
          return this.genIncDec(node.expr, node.prefix, node.op === '++' ? 1 : -1, want, line);
        }
        if (node.op === '!') {
          const r = this.allocTemp(want);
          r.signed = false;
          for (let i = 0; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
          const nw = this.naturalWidth(node.expr);
          const a = this.genExpr(node.expr, nw, true);
          this.emitMovfW(a.addr, a.sym, 0, line);
          for (let i = 1; i < a.width; i++) {
            this.ensureBank(a.addr + i, a.sym, line);
            this.emit(`IORWF ${this.ref(a.sym, i)}, W`, line);
          }
          this.ensureBank(r.addr, r.sym, line);
          this.emit('BTFSC STATUS, Z', line);
          this.emit(`INCF ${r.sym}, F`, line);
          this.freeTemp(a.width);
          return r;
        }
        if (node.op === '-') {
          const a = this.genExpr(node.expr, want, true);
          this.negateTemp(a, line);
          a.signed = this.signedOf(node);
          return a;
        }
        if (node.op === '~') {
          const a = this.genExpr(node.expr, want, true);
          for (let i = 0; i < a.width; i++) {
            this.ensureBank(a.addr + i, a.sym, line);
            this.emit(`COMF ${this.ref(a.sym, i)}, F`, line);
          }
          a.signed = this.signedOf(node);
          return a;
        }
        // '+' một ngôi: giữ nguyên giá trị.
        return this.genExpr(node.expr, want, true);
      }
      case 'assign':
        return this.genAssign(node, want, line);
      case 'call':
        return this.genCall(node, want, valueUsed, line);
      case 'comma': {
        // (a, b): tính a (bỏ kết quả, giữ tác dụng phụ), trả b.
        const lt = this.genExpr(node.left, this.naturalWidth(node.left), false);
        this.freeTemp(lt.width);
        return this.genExpr(node.right, want, valueUsed);
      }
      case 'ternary': {
        const r = this.allocTemp(want);
        r.signed = this.signedOf(node);
        const lthen = this.newLabel();
        const lelse = this.newLabel();
        const lend = this.newLabel();
        this.genCond(node.cond, lthen, lelse);
        this.emitLabel(lthen, line);
        const t = this.genExpr(node.then, want, true);
        this.copyValue(t, r.addr, r.sym, want, line);
        this.freeTemp(t.width);
        this.emit(`GOTO ${lend}`, line);
        this.emitLabel(lelse, line);
        const e = this.genExpr(node.else, want, true);
        this.copyValue(e, r.addr, r.sym, want, line);
        this.freeTemp(e.width);
        this.emitLabel(lend, line);
        return r;
      }
      default:
        this.err(line, `biểu thức chưa hỗ trợ (${node.kind})`);
        return this.dummyTemp(want);
    }
  }

  // ++/-- tiền tố (prefix=true) và hậu tố (prefix=false) trên 1 lvalue.
  genIncDec(targetNode, prefix, delta, want, line) {
    const lv = this.resolveLvalue(targetNode);
    if (lv.kind === 'bit') {
      this.err(line, 'không tăng/giảm được bit');
      return this.dummyTemp(want);
    }
    // Con trỏ: p++/p-- nhảy theo kích thước phần tử (int* nhảy 2 byte),
    // còn *p++/p[i]++ thì tăng GIÁ TRỊ phần tử nên delta giữ ±1.
    if (lv.kind === 'file' && lv.isPointer) delta *= lv.elemWidth;
    const w = lv.width;
    if (prefix) {
      const r = this.readLvalue(lv, w, line);
      r.signed = lv.signed;
      this.incDecTemp(r, delta, line);
      this.storeLvalue(lv, r, line);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    const r = this.readLvalue(lv, w, line);
    r.signed = lv.signed;
    const n = this.allocTemp(w);
    n.signed = lv.signed;
    this.copyValue(r, n.addr, n.sym, w, line);
    this.incDecTemp(n, delta, line);
    this.storeLvalue(lv, n, line);
    this.freeTemp(n.width);
    this.adjustTempWidth(r, want, line);
    return r;
  }

  // Tăng/giảm 1 biến tạm tại chỗ (delta = +1, -1, ±2 hoặc ±4;
  // ±2/±4 dùng cho p++ với con trỏ int*/long* — biến tạm con trỏ luôn
  // 2 byte nên nhánh đó chỉ lan truyền sang byte 1).
  incDecTemp(t, delta, line) {
    if (delta === 1) {
      this.ensureBank(t.addr, t.sym, line);
      this.emit(`INCF ${t.sym}, F`, line);
      // INCF đặt Z=1 khi byte vừa tăng tràn về 0 -> tăng byte kế tiếp.
      for (let i = 1; i < t.width; i++) {
        this.ensureBank(t.addr + i, t.sym, line);
        this.emit('BTFSC STATUS, Z', line);
        this.emit(`INCF ${this.ref(t.sym, i)}, F`, line);
      }
      return;
    }
    if (delta === -1) {
      if (t.width === 1) {
        this.ensureBank(t.addr, t.sym, line);
        this.emit(`DECF ${t.sym}, F`, line);
        return;
      }
      // Trừ 1 rồi lan truyền mượn: byte i trừ (1 - C), tức trừ 0 khi
      // không mượn (C=1), trừ 1 khi có mượn (C=0). DECF không đổi cờ C
      // nên không dùng được cho chuỗi mượn — phải dùng SUBWF như ở đây.
      this.emitMovlw(1, line);
      this.ensureBank(t.addr, t.sym, line);
      this.emit(`SUBWF ${t.sym}, F`, line);
      for (let i = 1; i < t.width; i++) {
        this.emitMovlw(0, line);
        this.emit('BTFSS STATUS, C', line);
        this.emit('ADDLW 1', line);
        this.ensureBank(t.addr + i, t.sym, line);
        this.emit(`SUBWF ${this.ref(t.sym, i)}, F`, line);
      }
      return;
    }
    // delta = ±2/±4 (chỉ gặp với biến tạm 2 byte: con trỏ int*/long*).
    const mag = Math.abs(delta);
    this.emitMovlw(mag, line);
    this.ensureBank(t.addr, t.sym, line);
    if (delta > 0) {
      this.emit(`ADDWF ${t.sym}, F`, line);
      if (t.width === 2) {
        this.ensureBank(t.addr + 1, t.sym, line);
        this.emit('BTFSC STATUS, C', line);
        this.emit(`INCF ${t.sym}+1, F`, line);
      }
    } else {
      this.emit(`SUBWF ${t.sym}, F`, line);
      if (t.width === 2) {
        this.ensureBank(t.addr + 1, t.sym, line);
        this.emit('BTFSS STATUS, C', line);
        this.emit(`DECF ${t.sym}+1, F`, line);
      }
    }
  }

  genAssign(node, want, line) {
    const lv = this.resolveLvalue(node.target);
    const op = node.op;
    if (op === '=' && lv.isStruct) {
      // Gán struct: chép cả khối từ địa chỉ nguồn sang địa chỉ đích.
      // Nguồn là "giá trị struct" = địa chỉ 2 byte (genExpr trả địa chỉ
      // cho biến struct / thành viên struct / lời gọi trả struct).
      const srcAddr = this.genExpr(node.value, 2, true);
      this.copyStruct(lv, srcAddr, line);
      this.freeTemp(srcAddr.width);
      // Giá trị của phép gán struct là đích (địa chỉ struct) — để
      // `a = b = c` chép tiếp được (b nhận địa chỉ của b, chép sang a).
      return this.lvalueAddrTemp(lv, line);
    }
    if (lv.isStruct) {
      this.err(line, 'struct không dùng được với gán hợp (+=, -=, ...) — chỉ dùng =');
      return this.dummyTemp(want);
    }
    if (op === '=') {
      const evalWidth = Math.max(want, lv.width);
      const v = this.genExpr(node.value, evalWidth, true);
      this.storeLvalue(lv, v, line);
      v.signed = lv.signed;
      this.adjustTempWidth(v, want, line);
      return v;
    }
    // Gán hợp: đọc -> tính -> ghi lại, ở đúng độ rộng của vế trái
    // (long thì tính 32-bit; char thì 8-bit — cộng/trừ/nhân/bit ở độ
    // rộng hẹp cho cùng byte thấp như tính rộng rồi cắt; riêng / và %
    // tính tối thiểu 16-bit theo thăng cấp C, như trong genExpr).
    const cw = (op === '/=' || op === '%=') ? Math.max(lv.width, 2) : lv.width;
    const t = this.readLvalue(lv, cw, line);
    t.signed = lv.signed;
    const v = this.genExpr(node.value, cw, true);
    v.signed = this.signedOf(node.value);
    // p += n / p -= n (lv chính là biến con trỏ): n đếm theo phần tử,
    // nhân với elemWidth trước khi cộng (int* thì n *= 2, long* n *= 4).
    if (lv.kind === 'file' && lv.isPointer && (op === '+=' || op === '-=')
      && (lv.elemWidth === 2 || lv.elemWidth === 4)) {
      const shifts = lv.elemWidth === 2 ? 1 : 2;
      for (let s = 0; s < shifts; s++) {
        this.emit('BCF STATUS, C', line);
        this.ensureBank(v.addr, v.sym, line);
        this.emit(`RLF ${v.sym}, F`, line);
        this.ensureBank(v.addr + 1, v.sym, line);
        this.emit(`RLF ${v.sym}+1, F`, line);
      }
    }
    this.computeBinary(op.slice(0, -1), t, v, line);
    this.storeLvalue(lv, t, line);
    this.freeTemp(v.width);
    t.signed = lv.signed;
    this.adjustTempWidth(t, want, line);
    return t;
  }

  // Tính a = a <op> b tại chỗ (a, b cùng độ rộng cw = 1 hoặc 2 byte).
  computeBinary(op, a, b, line) {
    const w = a.width;
    const top = w - 1;
    switch (op) {
      case '+': {
        // Cộng từng byte, nhớ lan truyền qua cờ C.
        // LƯU Ý: không dùng mẫu "MOVF a; BTFSC C; ADDLW 1; ADDWF b" cho
        // byte giữa — khi a_i = 0xFF và có nhớ vào, ADDLW tràn về 0 và
        // làm mất nhớ ra (ADDWF sau đó tính lại C từ 0 + b_i). Mẫu đó chỉ
        // đúng ở byte cao nhất (nhớ ra bị bỏ). Ở đây mỗi byte i > 0 rẽ
        // nhánh theo cờ nhớ: có nhớ thì cộng b_i rồi INCF thêm 1 (INCF
        // không đổi cờ C nên nhớ ra từ ADDWF còn nguyên, trừ khi INCF
        // tràn thì BSF C bù).
        this.emitMovfW(a.addr, a.sym, 0, line);
        this.ensureBank(b.addr, b.sym, line);
        this.emit(`ADDWF ${b.sym}, W`, line);
        this.emitMovwf(a.addr, a.sym, 0, line);
        for (let i = 1; i < w; i++) {
          const lcarry = this.newLabel();
          const ldone = this.newLabel();
          this.emit('BTFSC STATUS, C', line);
          this.emit(`GOTO ${lcarry}`, line);
          this.emitMovfW(b.addr, b.sym, i, line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`ADDWF ${this.ref(a.sym, i)}, F`, line);
          this.emit(`GOTO ${ldone}`, line);
          this.emitLabel(lcarry, line);
          this.emitMovfW(b.addr, b.sym, i, line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`ADDWF ${this.ref(a.sym, i)}, F`, line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`INCF ${this.ref(a.sym, i)}, F`, line);
          this.emit('BTFSC STATUS, Z', line);
          this.emit('BSF STATUS, C', line);
          this.emitLabel(ldone, line);
        }
        break;
      }
      case '-': {
        // Trừ từng byte, mượn lan truyền qua cờ C (C=0 là có mượn).
        // Cùng lưu ý như cộng: mẫu "ADDLW 1" mất mượn khi b_i = 0xFF.
        // Byte i > 0 rẽ nhánh theo cờ mượn: có mượn thì trừ b_i rồi DECF
        // thêm 1; mượn ra = 1 khi (a_i < b_i) hoặc (a_i == b_i, vì trừ
        // thêm 1 nữa) — trường hợp sau nhận ra nhờ Z=1 sau SUBWF.
        this.emitMovfW(b.addr, b.sym, 0, line);
        this.ensureBank(a.addr, a.sym, line);
        this.emit(`SUBWF ${a.sym}, W`, line);
        this.emitMovwf(a.addr, a.sym, 0, line);
        for (let i = 1; i < w; i++) {
          const lborrow = this.newLabel();
          const ldone = this.newLabel();
          this.emit('BTFSS STATUS, C', line);
          this.emit(`GOTO ${lborrow}`, line);
          this.emitMovfW(b.addr, b.sym, i, line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`SUBWF ${this.ref(a.sym, i)}, F`, line);
          this.emit(`GOTO ${ldone}`, line);
          this.emitLabel(lborrow, line);
          this.emitMovfW(b.addr, b.sym, i, line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`SUBWF ${this.ref(a.sym, i)}, F`, line);
          this.emit('BTFSC STATUS, Z', line);
          this.emit('BCF STATUS, C', line);
          this.ensureBank(a.addr + i, a.sym, line);
          this.emit(`DECF ${this.ref(a.sym, i)}, F`, line);
          this.emitLabel(ldone, line);
        }
        break;
      }
      case '&': case '|': case '^': {
        const mn = op === '&' ? 'ANDWF' : op === '|' ? 'IORWF' : 'XORWF';
        for (let i = 0; i < w; i++) {
          this.emitMovfW(a.addr, a.sym, i, line);
          this.ensureBank(b.addr + i, b.sym, line);
          this.emit(`${mn} ${this.ref(b.sym, i)}, W`, line);
          this.emitMovwf(a.addr, a.sym, i, line);
        }
        break;
      }
      case '*': {
        if (w === 4) {
          // Nhân 32-bit: chỉ cần 32 bit thấp (như C, tràn thì cắt) nên
          // phép nhân có dấu/không dấu cho cùng kết quả ở đây.
          this.usedMul32 = true;
          const ea = HELPER.__C_EA, eb = HELPER.__C_EB, er = HELPER.__C_ER;
          this.copyValue(a, ea.addr, ea.name, 4, line);
          this.copyValue(b, eb.addr, eb.name, 4, line);
          this.emit('CALL __C_MUL32', line);
          this.curBank = -1;
          this.copyValue({ addr: er.addr, sym: er.name, width: 4, signed: false }, a.addr, a.sym, w, line);
        } else {
          this.usedMul = true;
          const ma = HELPER.__C_MA, mb = HELPER.__C_MB, mr = HELPER.__C_MR;
          this.copyValue(a, ma.addr, ma.name, 2, line);
          this.copyValue(b, mb.addr, mb.name, 2, line);
          this.emit('CALL __C_MUL16', line);
          this.curBank = -1;
          this.copyValue({ addr: mr.addr, sym: mr.name, width: 2, signed: false }, a.addr, a.sym, w, line);
        }
        break;
      }
      case '/': case '%': {
        // Chia có dấu CHỈ khi cả 2 toán hạng đều có dấu (luật thăng cấp C:
        // ulong/int -> chia không dấu). Trước đây code luôn đi đường có
        // dấu nên `unsigned int 40000 / 2` ra sai (0x9C40 bị coi là âm,
        // kết quả 52768 thay vì 20000) — sửa luôn trong đợt này.
        // w = 4 dùng slot 32-bit (EA/EB/EQ/ER + __C_DIV32), w <= 2 dùng
        // slot 16-bit cũ (__C_DIV16); hw là độ rộng làm việc trong slot
        // (tối thiểu 2 byte vì slot chia 16-bit rộng 2 byte).
        const signedDiv = a.signed && b.signed;
        const is32 = w === 4;
        if (is32) this.usedDiv32 = true; else this.usedDiv = true;
        const hw = Math.max(w, 2);
        const sg = HELPER.__C_SG;
        const da = is32 ? HELPER.__C_EA : HELPER.__C_DA;
        const db = is32 ? HELPER.__C_EB : HELPER.__C_DB;
        const dq = is32 ? HELPER.__C_EQ : HELPER.__C_DQ;
        const dr = is32 ? HELPER.__C_ER : HELPER.__C_DR;
        this.emitClrf(sg.addr, sg.name, 0, line);
        if (signedDiv) {
          // Cờ dấu: SG bit0 = a âm, bit1 = b âm.
          let l1 = this.newLabel();
          this.ensureBank(a.addr + top, a.sym, line);
          this.emit(`BTFSS ${this.ref(a.sym, top)}, 7`, line);
          this.emit(`GOTO ${l1}`, line);
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BSF ${sg.name}, 0`, line);
          this.emitLabel(l1, line);
          l1 = this.newLabel();
          this.ensureBank(b.addr + top, b.sym, line);
          this.emit(`BTFSS ${this.ref(b.sym, top)}, 7`, line);
          this.emit(`GOTO ${l1}`, line);
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BSF ${sg.name}, 1`, line);
          this.emitLabel(l1, line);
          // Trị tuyệt đối của a, b.
          l1 = this.newLabel();
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSS ${sg.name}, 0`, line);
          this.emit(`GOTO ${l1}`, line);
          this.negateTemp(a, line);
          this.emitLabel(l1, line);
          l1 = this.newLabel();
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSS ${sg.name}, 1`, line);
          this.emit(`GOTO ${l1}`, line);
          this.negateTemp(b, line);
          this.emitLabel(l1, line);
        }
        this.copyValue(a, da.addr, da.name, hw, line);
        this.copyValue(b, db.addr, db.name, hw, line);
        this.emit(is32 ? 'CALL __C_DIV32' : 'CALL __C_DIV16', line);
        this.curBank = -1;
        const src = op === '/' ? dq : dr;
        this.copyValue({ addr: src.addr, sym: src.name, width: hw, signed: false }, a.addr, a.sym, w, line);
        if (!signedDiv) break;
        if (op === '/') {
          // Đổi dấu thương khi 2 dấu khác nhau.
          const l5 = this.newLabel(), l6 = this.newLabel(), l7 = this.newLabel();
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSS ${sg.name}, 0`, line);
          this.emit(`GOTO ${l5}`, line);
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSC ${sg.name}, 1`, line);
          this.emit(`GOTO ${l7}`, line);
          this.emit(`GOTO ${l6}`, line);
          this.emitLabel(l5, line);
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSS ${sg.name}, 1`, line);
          this.emit(`GOTO ${l7}`, line);
          this.emitLabel(l6, line);
          this.negateTemp(a, line);
          this.emitLabel(l7, line);
        } else {
          // Số dư cùng dấu với số bị chia.
          const l8 = this.newLabel();
          this.ensureBank(sg.addr, sg.name, line);
          this.emit(`BTFSS ${sg.name}, 0`, line);
          this.emit(`GOTO ${l8}`, line);
          this.negateTemp(a, line);
          this.emitLabel(l8, line);
        }
        break;
      }
      case '<<': case '>>': {
        const sh = HELPER.__C_SH;
        this.emitMovfW(b.addr, b.sym, 0, line);
        this.emitMovwf(sh.addr, sh.name, 0, line);
        const ldone = this.newLabel();
        const lloop = this.newLabel();
        this.ensureBank(sh.addr, sh.name, line);
        this.emit(`MOVF ${sh.name}, F`, line);
        this.emit('BTFSC STATUS, Z', line);
        this.emit(`GOTO ${ldone}`, line);
        this.emitLabel(lloop, line);
        this.emit('BCF STATUS, C', line);
        if (op === '<<') {
          for (let i = 0; i < w; i++) {
            this.ensureBank(a.addr + i, a.sym, line);
            this.emit(`RLF ${this.ref(a.sym, i)}, F`, line);
          }
        } else if (a.signed) {
          // Dịch phải số học: C = bit dấu trước khi RRF byte cao.
          this.ensureBank(a.addr + top, a.sym, line);
          this.emit(`BTFSC ${this.ref(a.sym, top)}, 7`, line);
          this.emit('BSF STATUS, C', line);
          for (let i = top; i >= 0; i--) {
            this.ensureBank(a.addr + i, a.sym, line);
            this.emit(`RRF ${this.ref(a.sym, i)}, F`, line);
          }
        } else {
          for (let i = top; i >= 0; i--) {
            this.ensureBank(a.addr + i, a.sym, line);
            this.emit(`RRF ${this.ref(a.sym, i)}, F`, line);
          }
        }
        this.ensureBank(sh.addr, sh.name, line);
        this.emit(`DECFSZ ${sh.name}, F`, line);
        this.emit(`GOTO ${lloop}`, line);
        this.emitLabel(ldone, line);
        break;
      }
      default:
        this.err(line, `toán tử ${op} chưa hỗ trợ`);
        break;
    }
  }

  // =========================================================================
  // ĐIỀU KIỆN: genCond(node, labelTrue, labelFalse) — nhảy tới đúng 1 nhãn
  // =========================================================================
  bitInfoOfExpr(node) {
    if (!node) return null;
    if (node.kind === 'member') {
      if (node.arrow) return null;
      const m = resolveMember(node.baseName, node.field);
      // Trường nhiều bit không test bằng BTFSS được -> null để genCond
      // đi đường chung (đọc giá trị trường rồi test != 0).
      if (m.error || m.kind === 'field') return null;
      return { reg: m.reg, regAddr: m.regAddr, bit: m.bit };
    }
    if (node.kind === 'ident') {
      const v = this.lookupVar(node.name, node.line);
      if (v.isBit) return { reg: v.bitReg, regAddr: v.bitRegAddr, bit: v.bit };
    }
    return null;
  }

  genCond(node, labelTrue, labelFalse) {
    const line = node ? node.line : 1;
    if (!node) { this.emit(`GOTO ${labelFalse}`, line); return; }
    switch (node.kind) {
      case 'binary':
        if (node.op === '&&') {
          const lm = this.newLabel();
          this.genCond(node.left, lm, labelFalse);
          this.emitLabel(lm, line);
          this.genCond(node.right, labelTrue, labelFalse);
          return;
        }
        if (node.op === '||') {
          const lm = this.newLabel();
          this.genCond(node.left, labelTrue, lm);
          this.emitLabel(lm, line);
          this.genCond(node.right, labelTrue, labelFalse);
          return;
        }
        if (['<', '>', '<=', '>=', '==', '!='].includes(node.op)) {
          this.compareBranch(node.op, node.left, node.right, labelTrue, labelFalse, line);
          return;
        }
        break;
      case 'unary':
        if (node.op === '!') { this.genCond(node.expr, labelFalse, labelTrue); return; }
        break;
      case 'num':
        this.emit(`GOTO ${node.value !== 0 ? labelTrue : labelFalse}`, line);
        return;
      default:
        break;
    }
    const bit = this.bitInfoOfExpr(node);
    if (bit) {
      this.ensureBank(bit.regAddr, bit.reg, line);
      this.emit(`BTFSS ${bit.reg}, ${bit.bit}`, line);
      this.emit(`GOTO ${labelFalse}`, line);
      this.emit(`GOTO ${labelTrue}`, line);
      return;
    }
    const t = this.genExpr(node, this.naturalWidth(node), true);
    this.emitMovfW(t.addr, t.sym, 0, line);
    for (let i = 1; i < t.width; i++) {
      this.ensureBank(t.addr + i, t.sym, line);
      this.emit(`IORWF ${this.ref(t.sym, i)}, W`, line);
    }
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${labelFalse}`, line);
    this.emit(`GOTO ${labelTrue}`, line);
    this.freeTemp(t.width);
  }

  // Rẽ nhánh so sánh: nhảy tới labelTrue / labelFalse.
  compareBranch(op, leftNode, rightNode, labelTrue, labelFalse, line) {
    const cw = Math.max(this.naturalWidth(leftNode), this.naturalWidth(rightNode));
    const a = this.genExpr(leftNode, cw, true);
    const b = this.genExpr(rightNode, cw, true);
    const signed = this.signedOf(leftNode) && this.signedOf(rightNode);
    if (signed && op !== '==' && op !== '!=') {
      // So sánh có dấu: lật bit dấu của byte cao rồi so không dấu.
      const top = cw - 1;
      this.emitMovlw(0x80, line);
      this.ensureBank(a.addr + top, a.sym, line);
      this.emit(`XORWF ${this.ref(a.sym, top)}, F`, line);
      this.emitMovlw(0x80, line);
      this.ensureBank(b.addr + top, b.sym, line);
      this.emit(`XORWF ${this.ref(b.sym, top)}, F`, line);
    }
    const eq = (lEq, lNe) => this.eqBranch(a, b, cw, lEq, lNe, line);
    const lt = (x, y, lLt, lGe) => this.ltBranch(x, y, cw, lLt, lGe, line);
    if (op === '==') eq(labelTrue, labelFalse);
    else if (op === '!=') eq(labelFalse, labelTrue);
    else if (op === '<') lt(a, b, labelTrue, labelFalse);
    else if (op === '>') lt(b, a, labelTrue, labelFalse);
    else if (op === '<=') {
      const lm = this.newLabel();
      eq(labelTrue, lm);
      this.emitLabel(lm, line);
      lt(a, b, labelTrue, labelFalse);
    } else if (op === '>=') {
      const lm = this.newLabel();
      eq(labelTrue, lm);
      this.emitLabel(lm, line);
      lt(b, a, labelTrue, labelFalse);
    }
    this.freeTemp(b.width);
    this.freeTemp(a.width);
  }

  // A == B ? labelEq : labelNe (so sánh không dấu, W đã dùng xong).
  // So từng byte từ thấp lên cao: byte nào khác là kết luận ngay.
  eqBranch(a, b, w, labelEq, labelNe, line) {
    for (let i = 0; i < w; i++) {
      this.emitMovfW(b.addr, b.sym, i, line);
      this.ensureBank(a.addr + i, a.sym, line);
      this.emit(`SUBWF ${this.ref(a.sym, i)}, W`, line);
      this.emit('BTFSS STATUS, Z', line);
      this.emit(`GOTO ${labelNe}`, line);
    }
    this.emit(`GOTO ${labelEq}`, line);
  }

  // A < B (không dấu) ? labelLt : labelGe.
  // So từng byte từ CAO xuống thấp: byte cao khác nhau thì kết luận ngay
  // (C=1 sau SUBWF là A >= B ở byte đó), bằng nhau thì xuống byte dưới.
  ltBranch(a, b, w, labelLt, labelGe, line) {
    if (w === 1) {
      this.emitMovfW(b.addr, b.sym, 0, line);
      this.ensureBank(a.addr, a.sym, line);
      this.emit(`SUBWF ${a.sym}, W`, line);
      this.emit('BTFSS STATUS, C', line);
      this.emit(`GOTO ${labelLt}`, line);
      this.emit(`GOTO ${labelGe}`, line);
      return;
    }
    for (let i = w - 1; i >= 1; i--) {
      const lnext = this.newLabel();
      this.emitMovfW(b.addr, b.sym, i, line);
      this.ensureBank(a.addr + i, a.sym, line);
      this.emit(`SUBWF ${this.ref(a.sym, i)}, W`, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lnext}`, line);
      this.emit('BTFSC STATUS, C', line);
      this.emit(`GOTO ${labelGe}`, line);
      this.emit(`GOTO ${labelLt}`, line);
      this.emitLabel(lnext, line);
    }
    this.emitMovfW(b.addr, b.sym, 0, line);
    this.ensureBank(a.addr, a.sym, line);
    this.emit(`SUBWF ${a.sym}, W`, line);
    this.emit('BTFSS STATUS, C', line);
    this.emit(`GOTO ${labelLt}`, line);
    this.emit(`GOTO ${labelGe}`, line);
  }

  // =========================================================================
  // GỌI HÀM + DELAY
  // =========================================================================
  genCall(node, want, valueUsed, line) {
    const name = node.name;
    // Gọi trực tiếp hàm ngắt: frontend đã chặn ở checkSemantics; đây là
    // lưới an toàn khi generateC được gọi thẳng không qua parseC.
    const callee = this.funcs.get(name);
    if (callee && callee.isr) {
      this.err(line, `không được gọi trực tiếp hàm ngắt ${name} — nó chỉ chạy khi ngắt xảy ra`);
      return this.dummyTemp(want);
    }
    if (name === '__delay_ms' || name === '__delay_us') {
      if (node.args.length !== 1) {
        this.err(line, `${name} cần 1 đối số`);
      } else {
        const v = evalConst(node.args[0]);
        if (v === null) {
          this.err(line, `${name} cần hằng số`);
        } else if (v < 0) {
          this.err(line, 'delay phải >= 0');
        } else {
          // 1 chu kỳ lệnh = 4 / _XTAL_FREQ giây.
          const cycles = name === '__delay_ms'
            ? Math.round((v * this.xtalFreq) / 4000)
            : Math.round((v * this.xtalFreq) / 4000000);
          this.emitDelay(cycles, line);
        }
      }
      if (valueUsed) this.err(line, 'hàm void không trả về giá trị');
      const r = this.allocTemp(want);
      r.signed = false;
      for (let i = 0; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
      return r;
    }
    // strlen(s): đếm byte tới '\0' lúc chạy (đúng với mọi chuỗi, kể cả
    // con trỏ trỏ vào giữa chuỗi như strlen(p+2)). Trả size_t 16-bit.
    // Không phải hằng lúc biên dịch: vòng lặp đọc qua FSR/INDF.
    if (name === 'strlen') {
      if (node.args.length !== 1) {
        this.err(line, 'strlen cần 1 đối số');
        return this.dummyTemp(want);
      }
      // Cấp kết quả TRƯỚC, con trỏ p sau (p nằm trên r -> free p xong r
      // vẫn còn nguyên, đúng kỷ luật LIFO của ngăn xếp tạm).
      const r = this.allocTemp(2);
      r.signed = false;
      const p = this.genExpr(node.args[0], 2, true);
      this.emitClrf(r.addr, r.sym, 0, line);
      this.emitClrf(r.addr, r.sym, 1, line);
      const lLoop = this.newLabel(), lDone = this.newLabel();
      this.emitLabel(lLoop, line);
      this.setFsrFromTemp(p, line);
      this.emit('MOVF INDF, W', line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lDone}`, line);
      // count++ (16-bit): INCF thấp, nếu tràn (Z=1) thì INCF cao.
      this.ensureBank(r.addr, r.sym, line);
      this.emit(`INCF ${r.sym}, F`, line);
      this.ensureBank(r.addr + 1, r.sym, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`INCF ${r.sym}+1, F`, line);
      // p++ (16-bit): cùng mẫu.
      this.ensureBank(p.addr, p.sym, line);
      this.emit(`INCF ${p.sym}, F`, line);
      this.ensureBank(p.addr + 1, p.sym, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`INCF ${p.sym}+1, F`, line);
      this.emit(`GOTO ${lLoop}`, line);
      this.emitLabel(lDone, line);
      this.freeTemp(p.width);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    // Các hàm chuỗi/bộ nhớ chuẩn C (xem genStrBuiltin).
    if (name === 'memset' || name === 'memcpy' || name === 'strcpy'
      || name === 'strcat' || name === 'strcmp') {
      return this.genStrBuiltin(name, node, want, line);
    }
    const fn = this.funcs.get(name);
    if (!fn) {
      this.err(line, `chưa khai báo hàm ${name}`);
      return this.dummyTemp(want);
    }
    if (fn.returnType === 'void' && valueUsed) {
      this.err(line, 'hàm void không trả về giá trị');
    }
    if (node.args.length !== fn.params.length) {
      this.err(line, `hàm ${name} cần ${fn.params.length} đối số`);
    }
    const r = this.allocTemp(want);
    r.signed = fn.retSigned;
    const n = Math.min(node.args.length, fn.params.length);
    for (let i = 0; i < n; i++) {
      const p = fn.params[i];
      // Tham số struct (truyền theo giá trị): chép cả khối từ địa chỉ
      // nguồn (genExpr trả địa chỉ cho struct) sang slot tham số.
      const isStructParam = p.type
        && (p.type.startsWith('struct:') || p.type.startsWith('union:')) && !p.isPointer;
      if (isStructParam) {
        const a = this.genExpr(node.args[i], 2, true);
        this.copyStruct(
          { kind: 'file', addr: p.addr, sym: p.sym, width: p.width, signed: false, line },
          a, line,
        );
        this.freeTemp(a.width);
      } else {
        const a = this.genExpr(node.args[i], p.width, true);
        this.copyValue(a, p.addr, p.sym, p.width, line);
        this.freeTemp(a.width);
      }
    }
    this.emit(`CALL ${fn.label}`, line);
    this.curBank = -1; // sau CALL, bank là không biết (xem ghi chú đầu file)
    if (fn.returnType !== 'void') {
      // Trả struct: "giá trị" là ĐỊA CHỈ của slot trả (để caller chép cả
      // khối). r đã cấp trước nên free nó rồi trả temp địa chỉ mới.
      const isStructRet = fn.returnType
        && (fn.returnType.startsWith('struct:') || fn.returnType.startsWith('union:'))
        && !fn.pointer;
      if (isStructRet) {
        this.freeTemp(r.width);
        const r2 = this.allocTemp(2);
        r2.signed = false;
        this.setByte(r2.addr, r2.sym, 0, fn.retAddr & 0xff, line);
        this.setByte(r2.addr, r2.sym, 1, (fn.retAddr >> 8) & 0xff, line);
        return r2;
      }
      this.copyValue(
        { addr: fn.retAddr, sym: fn.retSym, width: fn.retWidth, signed: fn.retSigned },
        r.addr, r.sym, want, line,
      );
      // Quy ước: W = byte thấp của giá trị trả.
      this.emitMovfW(fn.retAddr, fn.retSym, 0, line);
    } else {
      for (let i = 0; i < want; i++) this.emitClrf(r.addr, r.sym, i, line);
    }
    return r;
  }

  // Các hàm chuỗi/bộ nhớ chuẩn C, sinh vòng lặp FSR/INDF lúc chạy:
  //   memset(p, val, n)  -> p (gốc)   | memcpy(dst, src, n) -> dst (gốc)
  //   strcpy(dst, src)   -> dst (gốc) | strcat(dst, src)    -> dst (gốc)
  //   strcmp(a, b)       -> int có dấu (a[i]-b[i], 0 nếu bằng nhau)
  // FSR chỉ trỏ được 1 địa chỉ tại 1 thời điểm nên hàm 2 con trỏ phải
  // luân phiên đặt lại FSR và giữ byte đang chép trong 1 biến tạm 1 byte.
  // Kỷ luật tạm: kết quả r cấp TRƯỚC, đối số sau, scratch trên cùng;
  // free ngược lại, r còn lại để trả về.
  genStrBuiltin(name, node, want, line) {
    const need = (n) => {
      if (node.args.length !== n) {
        this.err(line, `${name} cần ${n} đối số`);
        return false;
      }
      return true;
    };
    // Kiểm tra n (16-bit) == 0: MOVF thấp,W; IORWF cao,W; Z=1 nếu cả 2 đều 0.
    const checkZero16 = (t, lDone) => {
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.ensureBank(t.addr + 1, t.sym, line);
      this.emit(`IORWF ${t.sym}+1, W`, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lDone}`, line);
    };
    if (name === 'memset') {
      if (!need(3)) return this.dummyTemp(want);
      const r = this.allocTemp(2); r.signed = false;
      const p = this.genExpr(node.args[0], 2, true);
      const v = this.genExpr(node.args[1], 1, true);
      const n = this.genExpr(node.args[2], 2, true);
      this.copyValue(p, r.addr, r.sym, 2, line); // r = p gốc
      const lLoop = this.newLabel(), lDone = this.newLabel();
      this.emitLabel(lLoop, line);
      checkZero16(n, lDone);
      this.setFsrFromTemp(p, line);
      this.emitMovfW(v.addr, v.sym, 0, line);
      this.emit('MOVWF INDF', line);
      this.incTemp16(p, line);
      this.decTemp16(n, line);
      this.emit(`GOTO ${lLoop}`, line);
      this.emitLabel(lDone, line);
      this.freeTemp(n.width); this.freeTemp(v.width); this.freeTemp(p.width);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    if (name === 'memcpy') {
      if (!need(3)) return this.dummyTemp(want);
      const r = this.allocTemp(2); r.signed = false;
      const d = this.genExpr(node.args[0], 2, true);
      const s = this.genExpr(node.args[1], 2, true);
      const n = this.genExpr(node.args[2], 2, true);
      const t = this.allocTemp(1); t.signed = false;
      this.copyValue(d, r.addr, r.sym, 2, line); // r = dst gốc
      const lLoop = this.newLabel(), lDone = this.newLabel();
      this.emitLabel(lLoop, line);
      checkZero16(n, lDone);
      // t = *s
      this.setFsrFromTemp(s, line);
      this.emit('MOVF INDF, W', line);
      this.emitMovwf(t.addr, t.sym, 0, line);
      // *d = t
      this.setFsrFromTemp(d, line);
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.emit('MOVWF INDF', line);
      this.incTemp16(d, line);
      this.incTemp16(s, line);
      this.decTemp16(n, line);
      this.emit(`GOTO ${lLoop}`, line);
      this.emitLabel(lDone, line);
      this.freeTemp(t.width);
      this.freeTemp(n.width);
      this.freeTemp(s.width); this.freeTemp(d.width);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    if (name === 'strcpy') {
      if (!need(2)) return this.dummyTemp(want);
      const r = this.allocTemp(2); r.signed = false;
      const d = this.genExpr(node.args[0], 2, true);
      const s = this.genExpr(node.args[1], 2, true);
      const t = this.allocTemp(1); t.signed = false;
      this.copyValue(d, r.addr, r.sym, 2, line); // r = dst gốc
      const lLoop = this.newLabel(), lDone = this.newLabel();
      this.emitLabel(lLoop, line);
      // t = *s
      this.setFsrFromTemp(s, line);
      this.emit('MOVF INDF, W', line);
      this.emitMovwf(t.addr, t.sym, 0, line);
      // *d = t
      this.setFsrFromTemp(d, line);
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.emit('MOVWF INDF', line);
      // Gặp '\0' (vừa chép xong) thì dừng — byte 0 đã được chép.
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lDone}`, line);
      this.incTemp16(d, line);
      this.incTemp16(s, line);
      this.emit(`GOTO ${lLoop}`, line);
      this.emitLabel(lDone, line);
      this.freeTemp(t.width);
      this.freeTemp(s.width); this.freeTemp(d.width);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    if (name === 'strcat') {
      if (!need(2)) return this.dummyTemp(want);
      const r = this.allocTemp(2); r.signed = false;
      const d = this.genExpr(node.args[0], 2, true);
      const s = this.genExpr(node.args[1], 2, true);
      const t = this.allocTemp(1); t.signed = false;
      this.copyValue(d, r.addr, r.sym, 2, line); // r = dst gốc
      // Pha 1: d tiến tới byte '\0' cuối chuỗi đích.
      const lScan = this.newLabel(), lCopy = this.newLabel(), lDone = this.newLabel();
      this.emitLabel(lScan, line);
      this.setFsrFromTemp(d, line);
      this.emit('MOVF INDF, W', line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lCopy}`, line);
      this.incTemp16(d, line);
      this.emit(`GOTO ${lScan}`, line);
      // Pha 2: chép như strcpy từ vị trí '\0' đó.
      this.emitLabel(lCopy, line);
      this.setFsrFromTemp(s, line);
      this.emit('MOVF INDF, W', line);
      this.emitMovwf(t.addr, t.sym, 0, line);
      this.setFsrFromTemp(d, line);
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.emit('MOVWF INDF', line);
      this.emitMovfW(t.addr, t.sym, 0, line);
      this.emit('BTFSC STATUS, Z', line);
      this.emit(`GOTO ${lDone}`, line);
      this.incTemp16(d, line);
      this.incTemp16(s, line);
      this.emit(`GOTO ${lCopy}`, line);
      this.emitLabel(lDone, line);
      this.freeTemp(t.width);
      this.freeTemp(s.width); this.freeTemp(d.width);
      this.adjustTempWidth(r, want, line);
      return r;
    }
    // strcmp(a, b)
    if (!need(2)) return this.dummyTemp(want);
    const r = this.allocTemp(2); r.signed = true;
    // r = 0 sẵn: chuỗi bằng nhau thì trả 0 mà không cần ghi lại.
    this.emitClrf(r.addr, r.sym, 0, line);
    this.emitClrf(r.addr, r.sym, 1, line);
    const a = this.genExpr(node.args[0], 2, true);
    const b = this.genExpr(node.args[1], 2, true);
    const t1 = this.allocTemp(1); t1.signed = false;
    const t2 = this.allocTemp(1); t2.signed = false;
    const lLoop = this.newLabel(), lDone = this.newLabel();
    const lEqual = this.newLabel(), lNeg = this.newLabel();
    this.emitLabel(lLoop, line);
    // t1 = *a ; t2 = *b
    this.setFsrFromTemp(a, line);
    this.emit('MOVF INDF, W', line);
    this.emitMovwf(t1.addr, t1.sym, 0, line);
    this.setFsrFromTemp(b, line);
    this.emit('MOVF INDF, W', line);
    this.emitMovwf(t2.addr, t2.sym, 0, line);
    // W = t1 - t2 (MOVF t2,W rồi SUBWF t1,W). Nếu bằng nhau (Z=1) -> lEqual.
    this.emitMovfW(t2.addr, t2.sym, 0, line);
    this.ensureBank(t1.addr, t1.sym, line);
    this.emit(`SUBWF ${t1.sym}, W`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lEqual}`, line);
    // Khác nhau: r = (int8)(t1 - t2), mở rộng dấu lên 16-bit.
    // Bit 7 của hiệu = 1 (âm) -> byte cao 0xFF; = 0 (dương) -> 0x00.
    // BTFSC: bit 7 = 0 (dương) thì bỏ qua GOTO -> CLRF; = 1 (âm) thì vào lNeg.
    this.emitMovwf(r.addr, r.sym, 0, line);
    this.emit(`BTFSC ${r.sym}, 7`, line);
    this.emit(`GOTO ${lNeg}`, line);
    this.emitClrf(r.addr, r.sym, 1, line);
    this.emit(`GOTO ${lDone}`, line);
    this.emitLabel(lNeg, line);
    this.emitMovlw(0xff, line);
    this.emitMovwf(r.addr, r.sym, 1, line);
    this.emit(`GOTO ${lDone}`, line);
    // Bằng nhau: nếu t1 == 0 (cả 2 hết chuỗi) -> trả 0; không thì a++, b++.
    this.emitLabel(lEqual, line);
    this.emitMovfW(t1.addr, t1.sym, 0, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lDone}`, line); // t1==0 -> r vẫn 0? (xem dưới)
    this.incTemp16(a, line);
    this.incTemp16(b, line);
    this.emit(`GOTO ${lLoop}`, line);
    this.emitLabel(lDone, line);
    this.freeTemp(t2.width); this.freeTemp(t1.width);
    this.freeTemp(b.width); this.freeTemp(a.width);
    this.adjustTempWidth(r, want, line);
    return r;
  }

  // Tăng 1 cho biến tạm 16-bit (có nhớ sang byte cao).
  incTemp16(t, line) {
    this.ensureBank(t.addr, t.sym, line);
    this.emit(`INCF ${t.sym}, F`, line);
    this.ensureBank(t.addr + 1, t.sym, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`INCF ${t.sym}+1, F`, line);
  }

  // Giảm 1 cho biến tạm 16-bit (có mượn sang byte cao).
  decTemp16(t, line) {
    const lNoBorrow = this.newLabel();
    const lDone = this.newLabel();
    this.emitMovfW(t.addr, t.sym, 0, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lNoBorrow}`, line);
    this.ensureBank(t.addr, t.sym, line);
    this.emit(`DECF ${t.sym}, F`, line);
    this.emit(`GOTO ${lDone}`, line);
    this.emitLabel(lNoBorrow, line);
    this.ensureBank(t.addr, t.sym, line);
    this.emit(`DECF ${t.sym}, F`, line);
    this.ensureBank(t.addr + 1, t.sym, line);
    this.emit(`DECF ${t.sym}+1, F`, line);
    this.emitLabel(lDone, line);
  }

  // Chọn (R, hi, lo) sao cho tổng chu kỳ R*(3*lo + 776*hi + 11) + 2 gần
  // nhất với target. R tối đa: mỗi lần lặp ngoài tối đa 198656 chu kỳ.
  delayParams(target) {
    if (target <= 15) return { nops: target, total: target };
    let best = null;
    const r0 = Math.max(1, Math.ceil((target - 2) / 198656));
    for (let R = Math.max(1, r0 - 1); R <= r0 + 1; R++) {
      const per = (target - 2) / R;
      const inner = per - 11;
      const hi0 = Math.max(0, Math.min(255, Math.floor((inner - 3) / 776)));
      for (let hi = Math.max(0, hi0 - 2); hi <= Math.min(255, hi0 + 2); hi++) {
        const lo0 = Math.round((inner - 3 - 776 * hi) / 3);
        for (let lo = Math.max(1, lo0 - 4); lo <= Math.min(255, lo0 + 4); lo++) {
          const total = R * (3 * lo + 776 * hi + 11) + 2;
          const e = Math.abs(total - target);
          if (!best || e < best.err) best = { R, hi, lo, total, err: e };
        }
      }
    }
    return best;
  }

  // Sinh delay inline. Công thức chu kỳ (đếm từng lệnh, ĐÃ KIỂM CHỨNG
  // bằng đo PC trên CPU mô phỏng — xem ghi chú về lệnh skip ở dưới):
  //   vòng trong (D1:D0): mỗi lần D0 đếm 1 tốn 3 chu kỳ (DECFSZ+GOTO),
  //     lần D0 về 0 cũng tốn 3 (DECFSZ skip GOTO = 3 chu kỳ trong
  //     simulator này, vì lệnh bị skip là GOTO 2 chu kỳ) -> mỗi lần chạy
  //     trong tốn 3*k chu kỳ (k = số đếm). Sau mỗi lần chạy (trừ lần cuối):
  //     MOVF+BTFSC-skip-GOTO+DECF+CLRF+GOTO = 1+3+1+1+2 = 8 chu kỳ.
  //     Sau lần cuối: MOVF+BTFSC+GOTO = 1+1+2 = 4 chu kỳ.
  //     -> tổng vòng trong = 3*lo + 776*hi + 4 chu kỳ.
  //   vòng ngoài: nạp D1/D0 tốn 4 + vòng trong + DECFSZ D2 (3 chu kỳ,
  //     kể cả lần cuối vì skip GOTO cũng tốn 3) -> mỗi lần lặp ngoài =
  //     3*lo + 776*hi + 11 chu kỳ.
  //   cộng 2 chu kỳ nạp D2 ở đầu -> tổng = R*(3*lo + 776*hi + 11) + 2
  //   (chưa kể BANKSEL trước vòng lặp nếu bank lúc gọi khác bank 0 —
  //   đã trừ 2 chu kỳ đó vào target trước khi giải).
  //   Vòng lặp nhỏ nhất (R=1, hi=0, lo=1) tốn 16 chu kỳ nên delay <= 15
  //   chu kỳ thì dùng NOP (1 chu kỳ mỗi NOP) cho chính xác.
  emitDelay(cycles, line) {
    if (cycles <= 0) return;
    const bankCost = this.curBank === 0 ? 0 : 2;
    const target = cycles - bankCost;
    if (target <= 0) {
      // Delay quá ngắn, không đủ chỗ cho BANKSEL: dùng NOP, bank thành không biết.
      for (let i = 0; i < cycles; i++) this.emit('NOP', line);
      this.curBank = -1;
      return;
    }
    if (target <= 15) {
      this.ensureBank(HELPER.__C_D0.addr, HELPER.__C_D0.name, line);
      for (let i = 0; i < target; i++) this.emit('NOP', line);
      return;
    }
    const p = this.delayParams(target);
    const d0 = HELPER.__C_D0, d1 = HELPER.__C_D1, d2 = HELPER.__C_D2;
    this.emit(`; delay ~${p.total + bankCost} chu ky (R=${p.R}, hi=${p.hi}, lo=${p.lo})`, line);
    this.ensureBank(d2.addr, d2.name, line);
    this.emitMovlw(p.R, line);
    this.emitMovwf(d2.addr, d2.name, 0, line);
    const lOut = this.newLabel(), lIn = this.newLabel(), lChk = this.newLabel();
    this.emitLabel(lOut, line, true);
    this.emitMovlw(p.hi, line);
    this.emitMovwf(d1.addr, d1.name, 0, line);
    this.emitMovlw(p.lo, line);
    this.emitMovwf(d0.addr, d0.name, 0, line);
    this.emitLabel(lIn, line, true);
    this.emit(`DECFSZ ${d0.name}, F`, line);
    this.emit(`GOTO ${lIn}`, line);
    this.emit(`MOVF ${d1.name}, F`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lChk}`, line);
    this.emit(`DECF ${d1.name}, F`, line);
    this.emit(`CLRF ${d0.name}`, line);
    this.emit(`GOTO ${lIn}`, line);
    this.emitLabel(lChk, line, true);
    this.emit(`DECFSZ ${d2.name}, F`, line);
    this.emit(`GOTO ${lOut}`, line);
    // curBank vẫn là 0 (mọi slot delay ở bank 0, nhãn keepBank).
  }

  // =========================================================================
  // CÂU LỆNH
  // =========================================================================
  genBlock(block) {
    this.scopes.push(new Map());
    for (const s of block.stmts) this.genStmt(s);
    this.scopes.pop();
  }

  genStmt(stmt) {
    if (!stmt) return;
    if (Array.isArray(stmt)) { for (const s of stmt) this.genStmt(s); return; }
    const line = stmt.line;
    switch (stmt.kind) {
      case 'block':
        this.genBlock(stmt);
        break;
      case 'vardecl': {
        const info = stmt._info;
        if (info) this.scopes[this.scopes.length - 1].set(stmt.name, info);
        // Biến static cục bộ: khởi tạo 1 lần lúc khởi động (ở __C_START),
        // không chạy lại mỗi lần đi qua câu khai báo — nếu không, giá trị
        // tích lũy (vd bộ đếm) sẽ bị reset về giá trị khởi tạo mỗi lần gọi hàm.
        if (!stmt.static) this.genVarDeclInit(stmt, info, line);
        break;
      }
      case 'expr': {
        if (stmt.expr) {
          const t = this.genExpr(stmt.expr, 1, false);
          this.freeTemp(t.width);
        }
        break;
      }
      case 'label': {
        // Nhãn: chỉ là 1 vị trí nhảy tới (tên duy nhất theo hàm, vì nhãn
        // sống ở phạm vi hàm trong C).
        const fnName = this.curFunc ? this.curFunc.name : 'GLOBAL';
        this.emitLabel(`__C_LBL_${fnName}_${stmt.name}`, line);
        break;
      }
      case 'goto': {
        const fnName = this.curFunc ? this.curFunc.name : 'GLOBAL';
        this.emit(`GOTO __C_LBL_${fnName}_${stmt.name}`, line);
        break;
      }
      case 'if': {
        const lthen = this.newLabel();
        const lelse = this.newLabel();
        const lend = this.newLabel();
        this.genCond(stmt.cond, lthen, lelse);
        this.emitLabel(lthen, line);
        this.genStmt(stmt.then);
        this.emit(`GOTO ${lend}`, line);
        this.emitLabel(lelse, line);
        if (stmt.else) this.genStmt(stmt.else);
        this.emitLabel(lend, line);
        break;
      }
      case 'while': {
        const lcond = this.newLabel();
        const lbody = this.newLabel();
        const lend = this.newLabel();
        this.emitLabel(lcond, line);
        this.genCond(stmt.cond, lbody, lend);
        this.emitLabel(lbody, line);
        this.loopStack.push({ breakLabel: lend, continueLabel: lcond });
        this.genStmt(stmt.body);
        this.loopStack.pop();
        this.emit(`GOTO ${lcond}`, line);
        this.emitLabel(lend, line);
        break;
      }
      case 'dowhile': {
        const lbody = this.newLabel();
        const lcond = this.newLabel();
        const lend = this.newLabel();
        this.emitLabel(lbody, line);
        this.loopStack.push({ breakLabel: lend, continueLabel: lcond });
        this.genStmt(stmt.body);
        this.loopStack.pop();
        this.emitLabel(lcond, line);
        this.genCond(stmt.cond, lbody, lend);
        this.emitLabel(lend, line);
        break;
      }
      case 'for': {
        this.scopes.push(new Map());
        if (stmt.init) this.genStmt(stmt.init);
        const lcond = this.newLabel();
        const lbody = this.newLabel();
        const lincr = this.newLabel();
        const lend = this.newLabel();
        this.emitLabel(lcond, line);
        if (stmt.cond) this.genCond(stmt.cond, lbody, lend);
        this.emitLabel(lbody, line);
        this.loopStack.push({ breakLabel: lend, continueLabel: lincr });
        this.genStmt(stmt.body);
        this.loopStack.pop();
        this.emitLabel(lincr, line);
        if (stmt.incr) {
          const t = this.genExpr(stmt.incr, 1, false);
          this.freeTemp(t.width);
        }
        this.emit(`GOTO ${lcond}`, line);
        this.emitLabel(lend, line);
        this.scopes.pop();
        break;
      }
      case 'break': {
        const ctx = this.loopStack[this.loopStack.length - 1];
        if (!ctx) this.err(line, 'break ở ngoài vòng lặp hoặc switch');
        else this.emit(`GOTO ${ctx.breakLabel}`, line);
        break;
      }
      case 'continue': {
        const ctx = this.loopStack[this.loopStack.length - 1];
        if (!ctx || !ctx.continueLabel) this.err(line, 'continue ở ngoài vòng lặp');
        else this.emit(`GOTO ${ctx.continueLabel}`, line);
        break;
      }
      case 'return': {
        const fn = this.curFunc;
        if (!fn) { this.err(line, 'return ở ngoài hàm'); break; }
        if (stmt.expr && fn.retWidth > 0) {
          // Trả struct: giá trị là địa chỉ nguồn — chép cả khối vào slot trả.
          const isStructRet = fn.returnType
            && (fn.returnType.startsWith('struct:') || fn.returnType.startsWith('union:'))
            && !fn.pointer;
          if (isStructRet) {
            const srcAddr = this.genExpr(stmt.expr, 2, true);
            this.copyStruct(
              { kind: 'file', addr: fn.retAddr, sym: fn.retSym, width: fn.retWidth, signed: false, line },
              srcAddr, line,
            );
            this.freeTemp(srcAddr.width);
          } else {
            const v = this.genExpr(stmt.expr, fn.retWidth, true);
            this.copyValue(v, fn.retAddr, fn.retSym, fn.retWidth, line);
            this.emitMovfW(fn.retAddr, fn.retSym, 0, line); // W = byte thấp
            this.freeTemp(v.width);
          }
        } else if (stmt.expr) {
          const v = this.genExpr(stmt.expr, 1, false);
          this.freeTemp(v.width);
        }
        this.emit(`GOTO ${fn.retLabel}`, line);
        break;
      }
      case 'switch': {
        // Tính giá trị switch ở độ rộng tự nhiên của biểu thức, tối thiểu
        // 16-bit (để case 300 không khớp nhầm char 44); switch trên long
        // thì so đủ 4 byte.
        const swWidth = Math.max(2, this.naturalWidth(stmt.expr));
        const sw = this.genExpr(stmt.expr, swWidth, true);
        const lend = this.newLabel();
        const ldefault = stmt.defaultStmts ? this.newLabel() : lend;
        const caseLabels = stmt.cases.map(() => this.newLabel());
        stmt.cases.forEach((c, i) => {
          const v = c.value;
          const lnext = this.newLabel();
          for (let k = 0; k < swWidth; k++) {
            this.emitMovlw(Math.floor(v / (256 ** k)) % 256, line);
            this.ensureBank(sw.addr + k, sw.sym, line);
            this.emit(`SUBWF ${this.ref(sw.sym, k)}, W`, line);
            this.emit('BTFSS STATUS, Z', line);
            this.emit(`GOTO ${lnext}`, line);
          }
          this.emit(`GOTO ${caseLabels[i]}`, line);
          this.emitLabel(lnext, line);
        });
        this.emit(`GOTO ${ldefault}`, line);
        this.scopes.push(new Map());
        const outer = this.loopStack[this.loopStack.length - 1];
        this.loopStack.push({ breakLabel: lend, continueLabel: outer ? outer.continueLabel : null });
        stmt.cases.forEach((c, i) => {
          this.emitLabel(caseLabels[i], line);
          for (const s of c.stmts) this.genStmt(s);
        });
        if (stmt.defaultStmts) {
          this.emitLabel(ldefault, line);
          for (const s of stmt.defaultStmts) this.genStmt(s);
        }
        this.loopStack.pop();
        this.scopes.pop();
        this.emitLabel(lend, line);
        this.freeTemp(sw.width);
        break;
      }
      default:
        this.err(line, `câu lệnh chưa hỗ trợ (${stmt.kind})`);
        break;
    }
  }

  // Khởi tạo 1 biến (cục bộ hoặc toàn cục). Slot đã cấp phát ở prepass.
  // Đếm số giá trị vô hướng mà 1 khởi tạo struct dạng PHẲNG sẽ tiêu thụ
  // (đệ quy: số=1, con trỏ=1, mảng=count, struct lồng=tổng lá của nó).
  countInitLeaves(structType) {
    const info = this.structs.get(structType.slice(structType.indexOf(':') + 1));
    if (!info) return 0;
    let n = 0;
    for (const m of info.members) {
      if (m.isPointer) n += 1;
      else if (m.isArray) n += m.arraySize || 0;
      else if (m.type && (m.type.startsWith('struct:') || m.type.startsWith('union:'))) n += this.countInitLeaves(m.type);
      else n += 1;
    }
    return n;
  }

  // Khởi tạo struct: {v1, v2, ...} theo thứ tự trường (lồng nhau cho
  // struct/array con, hoặc phẳng). baseAddr/baseSym là địa chỉ + ký hiệu
  // của đầu struct (baseSym có thể đã mang +offset của struct cha).
  // Trả số giá trị đã dùng.
  genStructInitValues(vals, structType, baseAddr, baseSym, line) {
    const info = this.structs.get(structType.slice(structType.indexOf(':') + 1));
    if (!info) { this.err(line, `struct ${structType} chưa định nghĩa`); return 0; }
    const writeScalar = (expr, width, off) => {
      const v = this.genExpr(expr, width, true);
      const mAddr = baseAddr + off;
      const mSym = off === 0 ? baseSym : `${baseSym}+${off}`;
      for (let i = 0; i < width; i++) {
        this.emitMovfW(v.addr, v.sym, i, line);
        this.emitMovwf(mAddr, mSym, i, line);
      }
      this.freeTemp(v.width);
    };
    let used = 0;
    for (const m of info.members) {
      if (m.isPointer) {
        if (used < vals.length && !Array.isArray(vals[used])) writeScalar(vals[used], 2, m.offset);
        used++;
      } else if (m.isArray) {
        if (used < vals.length && Array.isArray(vals[used])) {
          const flat = [];
          const flatten = (xs) => { for (const x of xs) { if (Array.isArray(x)) flatten(x); else flat.push(x); } };
          flatten(vals[used]);
          flat.forEach((e, j) => {
            if (j >= m.arraySize) return;
            writeScalar(e, m.elemWidth, m.offset + j * m.elemWidth);
          });
          used++;
        } else {
          for (let j = 0; j < m.arraySize && used < vals.length; j++, used++) {
            const e = vals[used];
            if (Array.isArray(e)) { this.err(line, 'khởi tạo struct: giá trị lồng không đúng chỗ'); break; }
            writeScalar(e, m.elemWidth, m.offset + j * m.elemWidth);
          }
        }
      } else if (m.type && (m.type.startsWith('struct:') || m.type.startsWith('union:'))) {
        const subSym = m.offset === 0 ? baseSym : `${baseSym}+${m.offset}`;
        if (used < vals.length && Array.isArray(vals[used])) {
          this.genStructInitValues(vals[used], m.type, baseAddr + m.offset, subSym, line);
          used++;
        } else {
          const n = this.countInitLeaves(m.type);
          const subVals = vals.slice(used, used + n);
          this.genStructInitValues(subVals, m.type, baseAddr + m.offset, subSym, line);
          used += n;
        }
      } else {
        if (used < vals.length && !Array.isArray(vals[used])) writeScalar(vals[used], m.width, m.offset);
        used++;
      }
    }
    return used;
  }

  genVarDeclInit(decl, info, line) {
    if (!decl || !decl.init || !info) return;
    if (info.isArray) {
      // Mảng struct: mỗi phần tử là 1 khởi tạo struct {…}.
      if (info.type && (info.type.startsWith('struct:') || info.type.startsWith('union:'))) {
        if (!Array.isArray(decl.init)) { this.err(line, 'khởi tạo mảng struct phải dùng { }'); return; }
        decl.init.forEach((el, j) => {
          if (j >= info.count) return;
          if (!Array.isArray(el)) { this.err(line, 'mỗi phần tử mảng struct khởi tạo bằng { }'); return; }
          const elOff = j * info.elemWidth;
          const elSym = elOff === 0 ? info.sym : `${info.sym}+${elOff}`;
          this.genStructInitValues(el, info.type, info.addr + elOff, elSym, line);
        });
        return;
      }
      if (decl.init.kind === 'str') {
        const bytes = [...decl.init.value].map((c) => c.charCodeAt(0) & 0xff);
        bytes.push(0); // '\0' kết chuỗi
        for (let i = 0; i < info.count; i++) {
          this.setByte(info.addr, info.sym, i, i < bytes.length ? bytes[i] : 0, line);
        }
        return;
      }
      if (Array.isArray(decl.init)) {
        // Làm phẳng khởi tạo lồng nhau {{1,2,3},{4,5,6}} -> [1,2,3,4,5,6]
        // (thứ tự hàng, như C); khởi tạo phẳng {1,2,3,4,5,6} cũng vậy.
        const flat = [];
        const flatten = (xs) => {
          for (const x of xs) {
            if (Array.isArray(x)) flatten(x);
            else flat.push(x);
          }
        };
        flatten(decl.init);
        flat.forEach((e, j) => {
          const v = this.genExpr(e, info.elemWidth, true);
          for (let i = 0; i < info.elemWidth; i++) {
            this.emitMovfW(v.addr, v.sym, i, line);
            this.emitMovwf(info.addr, info.sym, j * info.elemWidth + i, line);
          }
          this.freeTemp(v.width);
        });
        for (let j = flat.length; j < info.count; j++) {
          for (let i = 0; i < info.elemWidth; i++) {
            this.emitClrf(info.addr, info.sym, j * info.elemWidth + i, line);
          }
        }
        return;
      }
      this.err(line, 'khởi tạo mảng phải dùng { } hoặc chuỗi');
      return;
    }
    if (decl.init.kind === 'str' && !info.isPointer) {
      this.err(line, 'chuỗi chỉ dùng để khởi tạo mảng char hoặc con trỏ');
      return;
    }
    // Khởi tạo struct/union: {v1, v2, ...} theo thứ tự trường.
    if (info.type && (info.type.startsWith('struct:') || info.type.startsWith('union:')) && !info.isPointer) {
      if (!Array.isArray(decl.init)) {
        this.err(line, 'khởi tạo struct phải dùng { }');
        return;
      }
      this.genStructInitValues(decl.init, info.type, info.addr, info.sym, line);
      return;
    }
    // Con trỏ khởi tạo bằng chuỗi: genExpr('str') trả địa chỉ vùng nhớ tạm.
    const v = this.genExpr(decl.init, info.width, true);
    this.copyValue(v, info.addr, info.sym, info.width, line);
    this.freeTemp(v.width);
  }

  // =========================================================================
  // HÀM + KHUNG CHƯƠNG TRÌNH + HÀM TRỢ GIÚP RUNTIME
  // =========================================================================
  genFunction(fnInfo) {
    this.curFunc = fnInfo;
    // Hàm chạy trong ngữ cảnh ngắt (ISR + hàm nó gọi) dùng pool tạm riêng
    // __C_I0..15 để không đè biến tạm của code thường đang dở dang lúc
    // ngắt ập tới; xong thì trả lại pool thường.
    const inIsrCtx = !!(fnInfo.isr || fnInfo.isrContext);
    const savedPool = { base: this.tempBase, prefix: this.tempPrefix, size: this.tempPoolSize, top: this.tempTop };
    if (inIsrCtx) {
      this.tempBase = ISR_TEMP_BASE; this.tempPrefix = '__C_I'; this.tempPoolSize = ISR_TEMP_POOL_SIZE; this.tempTop = 0;
    }
    const globalScope = new Map();
    for (const { decl, info } of this.globals) {
      if (decl.line < fnInfo.def.line) globalScope.set(decl.name, info);
    }
    const paramScope = new Map();
    for (const p of fnInfo.params) {
      if (p.name) paramScope.set(p.name, { name: p.name, addr: p.addr, sym: p.sym, type: p.type, width: p.width, signed: p.signed, isPointer: p.isPointer, elemWidth: p.elemWidth, elemSigned: p.elemSigned, dims: p.dims || null });
    }
    this.scopes = [globalScope, paramScope];
    this.emitLabel(fnInfo.label);
    if (fnInfo.isr) this.emitIsrPrologue(fnInfo.def.line);
    this.genBlock(fnInfo.def.body);
    this.emitLabel(fnInfo.retLabel);
    if (fnInfo.isr) {
      // Mọi `return;` trong thân ISR nhảy tới đây (genStmt 'return' phát
      // GOTO retLabel); rơi khỏi cuối thân cũng tới đây. Khôi phục ngữ
      // cảnh rồi RETFIE (pop PC + set GIE) thay vì RETURN.
      this.emitIsrEpilogue(fnInfo.def.line);
      this.emit('RETFIE', fnInfo.def.line);
    } else {
      this.emit('RETURN');
    }
    this.scopes = [];
    this.curFunc = null;
    if (inIsrCtx) {
      this.tempBase = savedPool.base; this.tempPrefix = savedPool.prefix;
      this.tempPoolSize = savedPool.size; this.tempTop = savedPool.top;
    }
  }

  // Prologue/epilogue hàm ngắt (kiểu XC8): CPU khi ngắt chỉ push PC +
  // clear GIE, KHÔNG lưu ngữ cảnh (pic16.js step(), giống phần cứng
  // thật) nên ISR phải tự lưu/khôi phục W, STATUS, PCLATH, FSR vào 4 slot
  // chung 0x75-0x78 (không cần BANKSEL).
  //   Lưu: W trước (MOVWF không đổi cờ), rồi STATUS qua SWAPF (không đổi
  //   cờ), rồi PCLATH/FSR qua MOVF (đổi cờ Z nhưng Z đã lưu xong).
  //   Khôi phục ngược: FSR/PCLATH trước (MOVF làm lệch Z nhưng STATUS
  //   chưa khôi phục nên không sao), rồi STATUS (MOVWF không đổi cờ),
  //   rồi W qua SWAPF kép (không đổi cờ).
  // LƯU Ý TÁI NHẬP (giống XC8): hàm trợ giúp dùng slot cố định chung
  // (__C_MA... nhân/chia, __C_D0... delay) KHÔNG được tách riêng cho
  // ngắt — ISR mà nhân/chia/__delay_ms trong lúc code thường đang dở
  // phép nhân/chia/delay thì phép của code thường bị sai. Giữ thân ISR
  // ngắn (xoá cờ, đếm, bật/tắt chân) thì an toàn tuyệt đối.
  emitIsrPrologue(line) {
    const isw = HELPER.__C_ISW, iss = HELPER.__C_ISS, isp = HELPER.__C_ISP, isf = HELPER.__C_ISF;
    this.emit(`MOVWF ${isw.name}`, line);
    this.emit('SWAPF STATUS, W', line);
    this.emit(`MOVWF ${iss.name}`, line);
    this.emitMovfW(0x0a, 'PCLATH', 0, line);
    this.emit(`MOVWF ${isp.name}`, line);
    this.emitMovfW(0x04, 'FSR', 0, line);
    this.emit(`MOVWF ${isf.name}`, line);
  }
  emitIsrEpilogue(line) {
    const isw = HELPER.__C_ISW, iss = HELPER.__C_ISS, isp = HELPER.__C_ISP, isf = HELPER.__C_ISF;
    this.emitMovfW(isf.addr, isf.name, 0, line);
    this.emitMovwf(0x04, 'FSR', 0, line);
    this.emitMovfW(isp.addr, isp.name, 0, line);
    this.emitMovwf(0x0a, 'PCLATH', 0, line);
    this.emit(`SWAPF ${iss.name}, W`, line);
    this.emit('MOVWF STATUS', line);
    this.emit(`SWAPF ${isw.name}, F`, line);
    this.emit(`SWAPF ${isw.name}, W`, line);
  }

  emitCode() {
    if (!this.funcs.has('main')) {
      this.err(1, 'hàm main không có');
      return;
    }
    this.emit('ORG 0');
    this.emit('GOTO __C_START');
    if (this.isrFunc) {
      // Vector ngắt 0x04: CPU nhảy tới đây khi ngắt được phép xảy ra
      // (pic16.js step(): push PC, GIE=0, pc=0x04). Không có ISR thì
      // vùng 0x01-0x04 giữ 0 như trước (program[4] === 0).
      this.emit('ORG 4');
      this.emit(`GOTO ${this.isrFunc.label}`);
    }
    this.emitLabel('__C_START');
    // Khởi tạo biến toàn cục (chạy 1 lần trước main).
    const globalScope = new Map();
    for (const { decl, info } of this.globals) globalScope.set(decl.name, info);
    this.scopes = [globalScope];
    this.curFunc = null;
    for (const { decl, info } of this.globals) {
      if (info.isRom) continue; // mảng const nằm trong ROM, không khởi tạo RAM
      if (decl.init) this.genVarDeclInit(decl, info, decl.line);
    }
    // Khởi tạo biến static cục bộ (chạy 1 lần trước main, như biến toàn
    // cục): static int c = 0; trong hàm chỉ ghi giá trị 0 lúc khởi động,
    // các lần gọi hàm sau đó giữ nguyên giá trị tích lũy.
    for (const fnInfo of this.funcs.values()) {
      const statics = [];
      this.collectStaticLocals(fnInfo.def.body, statics);
      for (const d of statics) {
        if (d.init) this.genVarDeclInit(d, d._info, d.line);
      }
    }
    // Ghi nội dung các chuỗi literal dùng làm giá trị vào vùng nhớ tạm
    // (đã cấp slot ở prepass). Phải chạy trước main vì mọi hàm đều có
    // thể dùng con trỏ tới các chuỗi này.
    for (const [value, slot] of this.strLiterals) {
      const bytes = [...value].map((c) => c.charCodeAt(0) & 0xff);
      bytes.push(0); // '\0' kết chuỗi
      for (let i = 0; i < bytes.length; i++) {
        this.setByte(slot.addr, slot.sym, i, bytes[i], 1);
      }
    }
    this.scopes = [];
    this.emit('CALL __C_FN_MAIN');
    this.curBank = -1;
    this.emitLabel('__C_HALT');
    this.emit('GOTO __C_HALT');
    for (const fnInfo of this.funcs.values()) this.genFunction(fnInfo);
    if (this.usedMul) this.emitMul16();
    if (this.usedDiv) this.emitDiv16();
    if (this.usedMul32) this.emitMul32();
    if (this.usedDiv32) this.emitDiv32();
    this.emitRomTables();
    this.emit('END');
  }

  // Bảng ROM + helper đọc cho mảng const toàn cục.
  // Mỗi mảng có 1 bảng RETLW (1 từ/byte, theo thứ tự little-endian từng
  // phần tử) và 1 helper __C_ROM_<tên>:
  //   vào: W = chỉ số phần tử (byte thấp), __C_RF = số byte trong phần
  //     tử (0=thấp, 1=cao); ra: W = byte đó (RETLW trả về qua CALL).
  //   offset = chỉ số*elemWidth + __C_RF; đích = bảng + offset, tính
  //   bằng LOW/HIGH có nhớ (carry) nên bảng nằm ở trang nào cũng đúng.
  // Helper dùng 3 slot RAM chung __C_RI/__C_RF/__C_RT (0x79-0x7B) nên
  // không cần BANKSEL; PCLATH sau helper bị đổi — assembler tự chèn
  // PAGESEL ở lệnh nhảy sau CALL nên an toàn.
  emitRomTables() {
    if (!this.romArrays.length) return;
    const ri = HELPER.__C_RI, rf = HELPER.__C_RF, rt = HELPER.__C_RT;
    const line = null;
    for (const rom of this.romArrays) {
      this.emitLabel(rom.helperLabel, line);
      this.emit(`; ${rom.helperLabel}: doc 1 byte cua mang const ${rom.name} tu ROM`, line);
      this.emitMovwf(ri.addr, ri.name, 0, line); // __C_RI = chỉ số
      this.emitMovfW(ri.addr, ri.name, 0, line); // W = chỉ số
      if (rom.elemWidth === 2) this.emit(`ADDWF ${ri.name}, W`, line); // W = 2*chỉ số
      this.emit(`ADDWF ${rf.name}, W`, line); // W = offset = chỉ số*elemWidth + __C_RF
      this.emitMovwf(rt.addr, rt.name, 0, line); // __C_RT = offset
      this.emit(`MOVLW LOW ${rom.tableLabel}`, line);
      this.emit(`ADDWF ${rt.name}, W`, line); // W = LOW(bảng)+offset, C = nhớ
      this.emitMovwf(rt.addr, rt.name, 0, line); // __C_RT = LOW(đích)
      this.emit(`MOVLW HIGH ${rom.tableLabel}`, line);
      this.emit('BTFSC STATUS, C', line);
      this.emit('ADDLW 1', line);
      this.emit('MOVWF PCLATH', line);
      this.emitMovfW(rt.addr, rt.name, 0, line); // W = LOW(đích)
      this.emit('MOVWF PCL', line); // nhảy vào bảng -> RETLW trả về
      this.emitLabel(rom.tableLabel, line, true);
      for (const b of rom.bytes) this.emit(`RETLW ${hex2(b)}`, line);
    }
  }

  // __C_MUL16: MR = MA * MB, không dấu 16-bit, cộng-dịch 16 vòng.
  // MA, MB bị hủy; MR giữ kết quả; MC là bộ đếm.
  emitMul16() {
    const ma = HELPER.__C_MA, mb = HELPER.__C_MB, mr = HELPER.__C_MR, mc = HELPER.__C_MC;
    const line = null;
    this.emitLabel('__C_MUL16');
    this.emit('; __C_MUL16: MR = MA * MB (16-bit, cong-dich 16 vong)', null);
    this.emitClrf(mr.addr, mr.name, 0, line);
    this.emitClrf(mr.addr, mr.name, 1, line);
    this.emitMovlw(16, line);
    this.emitMovwf(mc.addr, mc.name, 0, line);
    const lloop = this.newLabel(), lnoadd = this.newLabel();
    this.emitLabel(lloop, line, true);
    this.ensureBank(mb.addr, mb.name, line);
    this.emit(`BTFSS ${mb.name}, 0`, line);
    this.emit(`GOTO ${lnoadd}`, line);
    this.emitMovfW(ma.addr, ma.name, 0, line);
    this.ensureBank(mr.addr, mr.name, line);
    this.emit(`ADDWF ${mr.name}, F`, line);
    this.emitMovfW(ma.addr, ma.name, 1, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit('ADDLW 1', line);
    this.ensureBank(mr.addr + 1, mr.name, line);
    this.emit(`ADDWF ${mr.name}+1, F`, line);
    this.emitLabel(lnoadd, line, true);
    this.emit('BCF STATUS, C', line);
    this.ensureBank(ma.addr, ma.name, line);
    this.emit(`RLF ${ma.name}, F`, line);
    this.ensureBank(ma.addr + 1, ma.name, line);
    this.emit(`RLF ${ma.name}+1, F`, line);
    this.emit('BCF STATUS, C', line);
    this.ensureBank(mb.addr + 1, mb.name, line);
    this.emit(`RRF ${mb.name}+1, F`, line);
    this.ensureBank(mb.addr, mb.name, line);
    this.emit(`RRF ${mb.name}, F`, line);
    this.ensureBank(mc.addr, mc.name, line);
    this.emit(`DECFSZ ${mc.name}, F`, line);
    this.emit(`GOTO ${lloop}`, line);
    this.emit('RETURN', line);
  }

  // __C_DIV16: DQ = DA / DB, DR = DA % DB, không dấu 16-bit, trừ-dịch 16 vòng.
  // DA bị hủy; DB giữ nguyên. DB == 0 -> DQ = 0, DR = DA.
  emitDiv16() {
    const da = HELPER.__C_DA, db = HELPER.__C_DB;
    const dq = HELPER.__C_DQ, dr = HELPER.__C_DR, dc = HELPER.__C_DC;
    const line = null;
    this.emitLabel('__C_DIV16');
    this.emit('; __C_DIV16: DQ = DA / DB, DR = DA % DB (khong dau 16-bit)', null);
    this.emitMovfW(db.addr, db.name, 0, line);
    this.ensureBank(db.addr + 1, db.name, line);
    this.emit(`IORWF ${db.name}+1, W`, line);
    const lzero = this.newLabel();
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lzero}`, line);
    this.emitClrf(dq.addr, dq.name, 0, line);
    this.emitClrf(dq.addr, dq.name, 1, line);
    this.emitClrf(dr.addr, dr.name, 0, line);
    this.emitClrf(dr.addr, dr.name, 1, line);
    this.emitMovlw(16, line);
    this.emitMovwf(dc.addr, dc.name, 0, line);
    const lloop = this.newLabel(), leq = this.newLabel(), lge = this.newLabel(), llt = this.newLabel();
    this.emitLabel(lloop, line, true);
    this.emit('BCF STATUS, C', line);
    this.ensureBank(da.addr, da.name, line);
    this.emit(`RLF ${da.name}, F`, line);
    this.ensureBank(da.addr + 1, da.name, line);
    this.emit(`RLF ${da.name}+1, F`, line);
    this.ensureBank(dr.addr, dr.name, line);
    this.emit(`RLF ${dr.name}, F`, line);
    this.ensureBank(dr.addr + 1, dr.name, line);
    this.emit(`RLF ${dr.name}+1, F`, line);
    this.emit('BCF STATUS, C', line);
    this.ensureBank(dq.addr, dq.name, line);
    this.emit(`RLF ${dq.name}, F`, line);
    this.ensureBank(dq.addr + 1, dq.name, line);
    this.emit(`RLF ${dq.name}+1, F`, line);
    // So sánh DR >= DB ?
    this.emitMovfW(db.addr, db.name, 1, line);
    this.ensureBank(dr.addr + 1, dr.name, line);
    this.emit(`SUBWF ${dr.name}+1, W`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${leq}`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(leq, line, true);
    this.emitMovfW(db.addr, db.name, 0, line);
    this.ensureBank(dr.addr, dr.name, line);
    this.emit(`SUBWF ${dr.name}, W`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(lge, line, true);
    // DR -= DB; đặt bit 0 của thương.
    this.emitMovfW(db.addr, db.name, 0, line);
    this.ensureBank(dr.addr, dr.name, line);
    this.emit(`SUBWF ${dr.name}, F`, line);
    this.emitMovfW(db.addr, db.name, 1, line);
    this.emit('BTFSS STATUS, C', line);
    this.emit('ADDLW 1', line);
    this.ensureBank(dr.addr + 1, dr.name, line);
    this.emit(`SUBWF ${dr.name}+1, F`, line);
    this.ensureBank(dq.addr, dq.name, line);
    this.emit(`BSF ${dq.name}, 0`, line);
    this.emitLabel(llt, line, true);
    this.ensureBank(dc.addr, dc.name, line);
    this.emit(`DECFSZ ${dc.name}, F`, line);
    this.emit(`GOTO ${lloop}`, line);
    this.emit('RETURN', line);
    this.emitLabel(lzero, line, true);
    this.emitClrf(dq.addr, dq.name, 0, line);
    this.emitClrf(dq.addr, dq.name, 1, line);
    this.emitMovfW(da.addr, da.name, 0, line);
    this.emitMovwf(dr.addr, dr.name, 0, line);
    this.emitMovfW(da.addr, da.name, 1, line);
    this.emitMovwf(dr.addr, dr.name, 1, line);
    this.emit('RETURN', line);
  }

  // __C_MUL32: ER = EA * EB, không dấu 32-bit (chỉ cần 32 bit thấp nên
  // có dấu/không dấu cho cùng kết quả), cộng-dịch 32 vòng.
  // EA, EB bị hủy; ER giữ kết quả; MC là bộ đếm (tái dùng của MUL16).
  emitMul32() {
    const ea = HELPER.__C_EA, eb = HELPER.__C_EB, er = HELPER.__C_ER, mc = HELPER.__C_MC;
    const line = null;
    this.emitLabel('__C_MUL32');
    this.emit('; __C_MUL32: ER = EA * EB (32-bit, cong-dich 32 vong)', null);
    for (let i = 0; i < 4; i++) this.emitClrf(er.addr, er.name, i, line);
    this.emitMovlw(32, line);
    this.emitMovwf(mc.addr, mc.name, 0, line);
    const lloop = this.newLabel(), lnoadd = this.newLabel();
    this.emitLabel(lloop, line, true);
    this.ensureBank(eb.addr, eb.name, line);
    this.emit(`BTFSS ${eb.name}, 0`, line);
    this.emit(`GOTO ${lnoadd}`, line);
    // ER += EA (cộng 32-bit qua computeBinary — mẫu ADDLW 1 inline
    // sẽ mất nhớ ở byte giữa).
    this.computeBinary('+', { addr: er.addr, sym: er.name, width: 4, signed: false }, { addr: ea.addr, sym: ea.name, width: 4, signed: false }, line);
    this.emitLabel(lnoadd, line, true);
    // EA <<= 1 (32-bit).
    this.emit('BCF STATUS, C', line);
    for (let i = 0; i < 4; i++) {
      this.ensureBank(ea.addr + i, ea.name, line);
      this.emit(`RLF ${this.ref(ea.name, i)}, F`, line);
    }
    // EB >>= 1 (32-bit, dịch logic).
    this.emit('BCF STATUS, C', line);
    for (let i = 3; i >= 0; i--) {
      this.ensureBank(eb.addr + i, eb.name, line);
      this.emit(`RRF ${this.ref(eb.name, i)}, F`, line);
    }
    this.ensureBank(mc.addr, mc.name, line);
    this.emit(`DECFSZ ${mc.name}, F`, line);
    this.emit(`GOTO ${lloop}`, line);
    this.emit('RETURN', line);
  }

  // __C_DIV32: EQ = EA / EB, ER = EA % EB, không dấu 32-bit, trừ-dịch
  // 32 vòng. EA bị hủy; EB giữ nguyên. EB == 0 -> EQ = 0, ER = EA.
  // DC là bộ đếm (tái dùng của DIV16).
  emitDiv32() {
    const ea = HELPER.__C_EA, eb = HELPER.__C_EB;
    const eq = HELPER.__C_EQ, er = HELPER.__C_ER, dc = HELPER.__C_DC;
    const line = null;
    this.emitLabel('__C_DIV32');
    this.emit('; __C_DIV32: EQ = EA / EB, ER = EA % EB (khong dau 32-bit)', null);
    // EB == 0 ?
    this.emitMovfW(eb.addr, eb.name, 0, line);
    for (let i = 1; i < 4; i++) {
      this.ensureBank(eb.addr + i, eb.name, line);
      this.emit(`IORWF ${this.ref(eb.name, i)}, W`, line);
    }
    const lzero = this.newLabel();
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${lzero}`, line);
    for (let i = 0; i < 4; i++) {
      this.emitClrf(eq.addr, eq.name, i, line);
      this.emitClrf(er.addr, er.name, i, line);
    }
    this.emitMovlw(32, line);
    this.emitMovwf(dc.addr, dc.name, 0, line);
    const lloop = this.newLabel(), lge = this.newLabel(), llt = this.newLabel();
    const leq = [this.newLabel(), this.newLabel(), this.newLabel()];
    this.emitLabel(lloop, line, true);
    // Dịch trái EA -> ER (bit cao nhất của EA vào bit thấp nhất của ER),
    // rồi dịch trái EQ (bit vào là 0, lát nữa BSF nếu ER >= EB).
    this.emit('BCF STATUS, C', line);
    for (let i = 0; i < 4; i++) {
      this.ensureBank(ea.addr + i, ea.name, line);
      this.emit(`RLF ${this.ref(ea.name, i)}, F`, line);
    }
    for (let i = 0; i < 4; i++) {
      this.ensureBank(er.addr + i, er.name, line);
      this.emit(`RLF ${this.ref(er.name, i)}, F`, line);
    }
    this.emit('BCF STATUS, C', line);
    for (let i = 0; i < 4; i++) {
      this.ensureBank(eq.addr + i, eq.name, line);
      this.emit(`RLF ${this.ref(eq.name, i)}, F`, line);
    }
    // So sánh ER >= EB ? (từ byte cao xuống thấp)
    this.emitMovfW(eb.addr, eb.name, 3, line);
    this.ensureBank(er.addr + 3, er.name, line);
    this.emit(`SUBWF ${er.name}+3, W`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${leq[0]}`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(leq[0], line, true);
    this.emitMovfW(eb.addr, eb.name, 2, line);
    this.ensureBank(er.addr + 2, er.name, line);
    this.emit(`SUBWF ${er.name}+2, W`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${leq[1]}`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(leq[1], line, true);
    this.emitMovfW(eb.addr, eb.name, 1, line);
    this.ensureBank(er.addr + 1, er.name, line);
    this.emit(`SUBWF ${er.name}+1, W`, line);
    this.emit('BTFSC STATUS, Z', line);
    this.emit(`GOTO ${leq[2]}`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(leq[2], line, true);
    this.emitMovfW(eb.addr, eb.name, 0, line);
    this.ensureBank(er.addr, er.name, line);
    this.emit(`SUBWF ${er.name}, W`, line);
    this.emit('BTFSC STATUS, C', line);
    this.emit(`GOTO ${lge}`, line);
    this.emit(`GOTO ${llt}`, line);
    this.emitLabel(lge, line, true);
    // ER -= EB (trừ 32-bit qua computeBinary); đặt bit 0 của thương.
    this.computeBinary('-', { addr: er.addr, sym: er.name, width: 4, signed: false }, { addr: eb.addr, sym: eb.name, width: 4, signed: false }, line);
    this.ensureBank(eq.addr, eq.name, line);
    this.emit(`BSF ${eq.name}, 0`, line);
    this.emitLabel(llt, line, true);
    this.ensureBank(dc.addr, dc.name, line);
    this.emit(`DECFSZ ${dc.name}, F`, line);
    this.emit(`GOTO ${lloop}`, line);
    this.emit('RETURN', line);
    this.emitLabel(lzero, line, true);
    for (let i = 0; i < 4; i++) this.emitClrf(eq.addr, eq.name, i, line);
    for (let i = 0; i < 4; i++) {
      this.emitMovfW(ea.addr, ea.name, i, line);
      this.emitMovwf(er.addr, er.name, i, line);
    }
    this.emit('RETURN', line);
  }

  // =========================================================================
  // LẮP RÁP VĂN BẢN ASM HOÀN CHỈNH + BẢN ĐỒ DÒNG
  // =========================================================================
  buildAsm() {
    const lines = [];
    const push = (text, line = null) => lines.push({ text, line });
    push('; c-codegen.js: hop ngu sinh tu C (XC8 subset) cho PIC16F877A');
    push('; Kieu: int/uint 16-bit, long/ulong 32-bit, little-endian; char/uchar 8-bit.');
    push('; Tham so: slot __P_<ham>_<i>; tra ve: slot __R_<ham> (+ W = byte thap).');
    push('; Bien tam: pool __C_T0..47 (bank 0). Quy uoc bank sau CALL: khong biet.');
    push('; Program toi da 8192 tu lenh (assembler tu chen PAGESEL qua trang 2048 tu).');
    // CBLOCK: gom symbol theo từng đoạn địa chỉ liên tục.
    const sorted = [...this.allocs].sort((a, b) => a.addr - b.addr);
    let expect = null;
    for (const a of sorted) {
      if (expect === null || a.addr !== expect) {
        if (expect !== null) push('ENDC');
        push(`CBLOCK 0x${a.addr.toString(16).toUpperCase()}`);
      }
      push(a.size > 1 ? `${a.name}:${a.size}` : a.name);
      expect = a.addr + a.size;
    }
    if (expect !== null) push('ENDC');
    for (const o of this.out) push(o.text, o.line);
    const text = lines.map((l) => l.text).join('\n') + '\n';
    this._finalLines = lines;
    return text;
  }

  buildMap() {
    const map = new Map();
    const lines = this._finalLines || [];
    lines.forEach((l, i) => {
      if (l.line !== null && l.line !== undefined) map.set(i + 1, l.line);
    });
    return map;
  }
}
