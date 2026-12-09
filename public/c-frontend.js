// c-frontend.js — FRONTEND cho trình biên dịch C (tập con XC8) của PIC16F877A.
//
// Đọc code C -> tiền xử lý -> lexer -> parser -> cây AST.
// KHÔNG sinh hợp ngữ, KHÔNG sinh mã máy: subagent codegen sẽ đọc AST này
// và sinh hợp ngữ rồi dùng assemble() trong public/pic16.js.
//
// Cách dùng:
//   import { parseC } from './c-frontend.js';
//   const { ast, errors, xtalFreq } = parseC(source);
//   // errors = []  -> ast hợp lệ, dùng được cho codegen
//   // errors != [] -> ast = null, báo lỗi cho sinh viên (errors[i] = {line, message})
//   // xtalFreq lấy từ #define _XTAL_FREQ, mặc định 4000000 (4 MHz)
//
// ---------------------------------------------------------------------------
// DẠNG AST (hợp đồng với codegen — đừng đổi tên kind/field nếu không báo
// cho subagent codegen):
//
// Program   {kind:'program', decls:[FuncDef|VarDecl...], defines:{TÊN: 'giá trị'}}
//   defines: toàn bộ #define (dạng chuỗi, vd _XTAL_FREQ -> '4000000'),
//   để codegen tra cứu. Không có trong hợp đồng gốc nhưng cần cho codegen.
// FuncDef   {kind:'func', name, returnType, params:[{name, type}], body:Block|null, line}
//   returnType/type là chuỗi: 'void' | 'char' | 'uchar' | 'int' | 'uint'
//   (unsigned char -> 'uchar', unsigned int -> 'uint'). body = null chỉ khi
//   là khai báo mẫu (prototype) dạng `void f(int);` — codegen bỏ qua.
//   Param có thể có thêm field pointer (số cấp con trỏ, vd `char *s` -> 1).
// VarDecl   {kind:'vardecl', type, name, arraySize:number|null, init:Expr|null|Expr[],
//            isArray:boolean, line}
//   arraySize = null khi không phải mảng, hoặc mảng không ghi kích thước
//   (vd `char s[] = "hi";` — phân biệt bằng isArray). Mảng khởi tạo
//   `{1,2,3}` thì init là mảng các Expr; `char s[]="hi"` thì init là Str.
//   Có thể có thêm field pointer (số cấp con trỏ, vd `char *p;` -> 1).
// Block     {kind:'block', stmts:[Stmt...], line}
// Stmt:
//   ExprStmt {kind:'expr', expr:Expr|null, line}        (expr=null: câu lệnh `;`)
//   If       {kind:'if', cond, then:Stmt, else:Stmt|null, line}
//   While    {kind:'while', cond, body:Stmt, line}
//   DoWhile  {kind:'dowhile', cond, body:Stmt, line}
//   For      {kind:'for', init:Stmt|null, cond:Expr|null, incr:Expr|null, body:Stmt, line}
//     init là VarDecl (1 biến, vd `for (int i=0;...)`), hoặc Block chứa nhiều
//     VarDecl (vd `for (int i=0, j=0;...)`), hoặc ExprStmt, hoặc null.
//   Break    {kind:'break', line}
//   Continue {kind:'continue', line}
//   Return   {kind:'return', expr:Expr|null, line}
//   Switch   {kind:'switch', expr, cases:[{value:number, stmts:[Stmt...]}],
//             defaultStmts:[Stmt...]|null, line}
//   VarDecl  (khai báo biến cục bộ — dùng chung node VarDecl ở trên)
// Expr:
//   Num     {kind:'num', value:number, type:'int'|'char', line}
//           ('A' -> value 65, type 'char'; số nguyên -> type 'int')
//   Str     {kind:'str', value:string, line}
//   Ident   {kind:'ident', name:string, line}
//   Binary  {kind:'binary', op, left, right, line}
//           op: '+','-','*','/','%','<<','>>','<','>','<=','>=','==','!=',
//               '&','|','^','&&','||'
//   Unary   {kind:'unary', op, expr, prefix:boolean, line}
//           op: '-','!','~','++','--','+','*','&'
//           ('*' và '&' là con trỏ: parser nhận cú pháp, codegen xử lý
//           con trỏ 1 cấp (*p, &x, p[i], p+i); **p, p->x, mảng con trỏ thì
//           codegen báo lỗi rõ. 'cast' xem dưới.)
//           Riêng ép kiểu `(unsigned char)x` -> {kind:'unary', op:'cast',
//           castType:'uchar', expr, prefix:true, line}; ép kiểu tới con trỏ
//           `(unsigned char *)x` thì node có thêm field pointer (số cấp).
//   Assign  {kind:'assign', op, target, value, line}
//           op: '=','+=','-=','*=','/=','%=','&=','|=','^=','<<=','>>='
//           target thường là Ident | Member | Index (hoặc Unary '*' cho *p=...)
//   Call    {kind:'call', name:string, args:[Expr...], line}
//           Hai hàm builtin __delay_ms/__delay_us được parser chấp nhận mà
//           không cần định nghĩa (codegen xử lý riêng, theo _XTAL_FREQ).
//   Index   {kind:'index', base:Expr, index:Expr, line}      (a[i])
//   Member  {kind:'member', baseName:string, field:string, line}
//           CHỈ dạng Xbits.Y, vd PORTBbits.RB0 (baseName là tên struct,
//           field là tên bit). Dạng con trỏ p->x cũng ra node này nhưng
//           có thêm field arrow:true (codegen báo "chưa hỗ trợ con trỏ").
//   Ternary {kind:'ternary', cond, then, else, line}
// ---------------------------------------------------------------------------
// Thứ tự ưu tiên toán tử (thấp -> cao): gán < ?: < || < && < | < ^ < & <
// ==/!= < quan hệ < shift < cộng/trừ < nhân/chia/mod < một ngôi < hậu tố
// (call/index/member/++/--).
//
// Kiểm tra ngữ nghĩa tối thiểu ở parser: hàm main phải tồn tại; biến dùng
// trước khi khai báo trong cùng phạm vi -> lỗi; gọi hàm chưa định nghĩa ->
// lỗi (trừ __delay_ms/__delay_us); return có giá trị trong hàm void -> lỗi;
// break/continue ngoài vòng lặp/switch -> lỗi. KHÔNG kiểm tra kiểu chặt.
//
// Lỗi trả về dạng [{line, message}] — line là số dòng C GỐC, message tiếng
// Việt ngắn gọn cho sinh viên. Gặp lỗi cú pháp đầu tiên thì dừng parse
// (ast=null); lỗi ngữ nghĩa thì gom nhiều lỗi một lúc.
// ---------------------------------------------------------------------------

// --- Tên thanh ghi / bit PIC16F877A (từ public/pic16.js: REGISTERS +
// BIT_NAMES) và các struct bit kiểu XC8 (PORTBbits, TRISBbits...). Những tên
// này được coi là "đã khai báo sẵn" (do #include <xc.h> cung cấp) nên dùng
// trong code C không bị báo "chưa khai báo biến". ---
const SFR_NAMES = new Set([
  // REGISTERS (pic16.js)
  'INDF', 'TMR0', 'PCL', 'STATUS', 'FSR', 'PORTA', 'PORTB', 'PORTC', 'PORTD',
  'PORTE', 'PCLATH', 'INTCON', 'PIR1', 'PIR2', 'TMR1L', 'TMR1H', 'T1CON',
  'TMR2', 'T2CON', 'SSPBUF', 'SSPCON', 'CCPR1L', 'CCPR1H', 'CCP1CON',
  'RCSTA', 'TXREG', 'RCREG', 'CCPR2L', 'CCPR2H', 'CCP2CON', 'ADRESH',
  'ADCON0', 'OPTION_REG', 'OPTION', 'TRISA', 'TRISB', 'TRISC', 'TRISD',
  'TRISE', 'PIE1', 'PIE2', 'PCON', 'SSPCON2', 'PR2', 'SSPADD', 'SSPSTAT',
  'TXSTA', 'SPBRG', 'CMCON', 'CVRCON', 'ADRESL', 'ADCON1', 'EEDATA',
  'EEADR', 'EECON1', 'EECON2', 'EEDATH', 'EEADRH',
  // BIT_NAMES (pic16.js)
  'C', 'DC', 'Z', 'PD', 'TO', 'RP0', 'RP1', 'IRP', 'nPD', 'nTO', 'CARRY', 'ZERO',
  'RBIF', 'INTF', 'TMR0IF',
  'RBIE', 'INTE', 'TMR0IE', 'PEIE', 'GIE', 'T0IF', 'T0IE', 'ADON', 'GO', 'GO_DONE', 'DONE',
  'NOT_DONE', 'GO_nDONE', 'nDONE', 'CHS0', 'CHS1', 'CHS2', 'ADCS0', 'ADCS1', 'ADIF', 'RCIF',
  'TXIF', 'TMR1IF', 'TMR2IF', 'CCP1IF', 'SSPIF', 'PSPIF', 'TX9', 'TXEN',
  'SYNC', 'BRGH', 'TRMT', 'TX9D', 'CSRC', 'TXD8', 'nTX8', 'TX8_9', 'SPEN', 'RX9', 'SREN', 'CREN',
  'ADDEN', 'FERR', 'OERR', 'RX9D', 'RCD8', 'RC9', 'nRC8', 'RC8_9', 'PS0', 'PS1', 'PS2', 'PSA', 'T0SE',
  'T0CS', 'INTEDG', 'RBPU', 'nRBPU', 'ADFM', 'PCFG0', 'PCFG1', 'PCFG2', 'PCFG3',
  'PSPMODE', 'IBOV', 'OBF', 'IBF', 'ADCS2', 'NOT_BOR', 'NOT_POR', 'nBOR', 'nPOR', 'nBO', 'CCP2IF', 'BCLIF',
  'EEIF', 'CMIF', 'CM0', 'CM1', 'CM2', 'CIS', 'C1INV', 'C2INV', 'C1OUT',
  'C2OUT', 'CVR0', 'CVR1', 'CVR2', 'CVR3', 'CVRSS', 'CVRR', 'CVROE',
  'CVREN', 'RD', 'WR', 'WREN', 'WRERR', 'EEPGD', 'SEN', 'RSEN', 'PEN',
  'RCEN', 'ACKEN', 'ACKDT', 'ACKSTAT', 'GCEN', 'TMR1ON', 'TMR1CS', 'T1SYNC', 'nT1SYNC', 'T1INSYNC',
  'NOT_T1SYNC', 'T1OSCEN', 'T1CKPS0', 'T1CKPS1', 'T2CKPS0', 'T2CKPS1',
  'TMR2ON', 'TOUTPS0', 'TOUTPS1', 'TOUTPS2', 'TOUTPS3', 'CCP1M0', 'CCP1M1',
  'CCP1M2', 'CCP1M3', 'CCP1Y', 'CCP1X', 'CCP2M0', 'CCP2M1', 'CCP2M2',
  'CCP2M3', 'CCP2Y', 'CCP2X', 'SSPM0', 'SSPM1', 'SSPM2', 'SSPM3', 'CKP',
  'SSPEN', 'SSPOV', 'WCOL', 'BF', 'UA', 'R_NW', 'D_NA', 'CKE', 'SMP', 'R', 'S', 'P', 'D',
  'R_nW', 'D_nA', 'I2C_READ', 'I2C_START', 'I2C_STOP', 'I2C_DATA', 'nW', 'nA', 'nWRITE',
  'nADDRESS', 'R_W', 'D_A', 'READ_WRITE', 'DATA_ADDRESS',
  'TMR1IE', 'TMR2IE', 'CCP1IE', 'SSPIE', 'TXIE', 'RCIE', 'ADIE', 'PSPIE',
  'CCP2IE', 'BCLIE', 'EEIE', 'CMIE',
  'RA0', 'RA1', 'RA2', 'RA3', 'RA4', 'RA5',
  'RB0', 'RB1', 'RB2', 'RB3', 'RB4', 'RB5', 'RB6', 'RB7',
  'RC0', 'RC1', 'RC2', 'RC3', 'RC4', 'RC5', 'RC6', 'RC7',
  'RD0', 'RD1', 'RD2', 'RD3', 'RD4', 'RD5', 'RD6', 'RD7',
  'RE0', 'RE1', 'RE2',
  'TRISA0', 'TRISA1', 'TRISA2', 'TRISA3', 'TRISA4', 'TRISA5',
  'TRISB0', 'TRISB1', 'TRISB2', 'TRISB3', 'TRISB4', 'TRISB5', 'TRISB6', 'TRISB7',
  'TRISC0', 'TRISC1', 'TRISC2', 'TRISC3', 'TRISC4', 'TRISC5', 'TRISC6', 'TRISC7',
  'TRISD0', 'TRISD1', 'TRISD2', 'TRISD3', 'TRISD4', 'TRISD5', 'TRISD6', 'TRISD7',
  'TRISE0', 'TRISE1', 'TRISE2',
  // Struct bit kiểu XC8 (tên ...bits — parser còn chấp nhận mọi tên
  // kết thúc bằng "bits", nên danh sách này chỉ để tra cứu rõ ràng)
  'PORTAbits', 'PORTBbits', 'PORTCbits', 'PORTDbits', 'PORTEbits',
  'TRISAbits', 'TRISBbits', 'TRISCbits', 'TRISDbits', 'TRISEbits',
  'INTCONbits', 'STATUSbits', 'ADCON0bits', 'ADCON1bits', 'TXSTAbits',
  'RCSTAbits', 'PIR1bits', 'PIR2bits', 'PIE1bits', 'PIE2bits', 'T1CONbits',
  'T2CONbits', 'OPTION_REGbits', 'SSPCONbits', 'SSPSTATbits', 'CCP1CONbits',
  'CCP2CONbits', 'CMCONbits', 'CVRCONbits', 'EECON1bits', 'PCLATHbits',
  'PCONbits', 'SSPCON2bits',
]);

// Hàm builtin do codegen xử lý riêng (không cần định nghĩa trong code C).
const BUILTIN_FUNCS = new Set(['__delay_ms', '__delay_us', 'strlen', 'memset', 'memcpy', 'strcpy', 'strcat', 'strcmp']);

const DEFAULT_XTAL_FREQ = 4000000;

const KEYWORDS = new Set([
  'void', 'char', 'unsigned', 'int', 'signed', 'short', 'long', 'float',
  'double', 'const', 'static', 'volatile', 'if', 'else', 'while', 'do',
  'for', 'switch', 'case', 'default', 'break', 'continue', 'return',
  'struct', 'union', 'enum', 'typedef', 'extern', 'goto',
]);

const TYPE_KEYWORDS = new Set([
  'void', 'char', 'unsigned', 'int', 'signed', 'short', 'long', 'float', 'double',
]);
const QUALIFIERS = new Set(['const', 'static', 'volatile']);
const UNSUPPORTED_TYPES = new Set(['short', 'float', 'double']);

// Kiểu số nguyên độ rộng cố định của <stdint.h> (XC8) + kiểu chuẩn của
// <stdbool.h>/<stddef.h>: ánh xạ về kiểu nội bộ sẵn có ('char' 8-bit có
// dấu, 'uchar' 8-bit không dấu, 'int' 16-bit có dấu, 'uint' 16-bit không
// dấu, 'long' 32-bit có dấu, 'ulong' 32-bit không dấu). Nhận cả khi không
// có #include tương ứng (theo cách compiler này vẫn nhận sẵn tên thanh
// ghi/bit của <xc.h>).
// - int_least*_t / int_fast*_t: ánh xạ theo đúng độ rộng (đơn giản hoá:
//   XC8 thật định nghĩa int_fast8_t là int 16-bit vì truy cập 8-bit chậm
//   hơn trên PIC, nhưng ở đây giữ đúng độ rộng để sizeof/kiểu không gây
//   bất ngờ cho sinh viên).
// - intptr_t/uintptr_t: con trỏ của cx8 là 16-bit nên ánh xạ về int/uint.
// - bool/_Bool (stdbool.h): XC8 định nghĩa _Bool là 1 byte -> 'uchar'.
// - size_t (stddef.h): XC8 trên PIC16 định nghĩa là unsigned int -> 'uint'.
// - Kiểu 32-bit (int32_t/uint32_t, *32_t, intmax_t/uintmax_t): ánh xạ về
//   'long'/'ulong' (long trên PIC16 là 32-bit, như XC8 thật).
const TYPE_ALIASES = new Map([
  ['int8_t', 'char'], ['uint8_t', 'uchar'],
  ['int16_t', 'int'], ['uint16_t', 'uint'],
  ['int32_t', 'long'], ['uint32_t', 'ulong'],
  ['int_least8_t', 'char'], ['uint_least8_t', 'uchar'],
  ['int_least16_t', 'int'], ['uint_least16_t', 'uint'],
  ['int_least32_t', 'long'], ['uint_least32_t', 'ulong'],
  ['int_fast8_t', 'char'], ['uint_fast8_t', 'uchar'],
  ['int_fast16_t', 'int'], ['uint_fast16_t', 'uint'],
  ['int_fast32_t', 'long'], ['uint_fast32_t', 'ulong'],
  ['intmax_t', 'long'], ['uintmax_t', 'ulong'],
  ['intptr_t', 'int'], ['uintptr_t', 'uint'],
  ['bool', 'uchar'], ['_Bool', 'uchar'], ['size_t', 'uint'],
  // __bit (XC8): biến 1 bit; cx8 lưu như 1 byte, giá trị 0/1 (không lấy
  // được địa chỉ như XC8 thật — dùng & trên __bit sẽ cho địa chỉ byte chứa).
  ['__bit', 'uchar'],
]);

// Hằng chuẩn của C (là macro trong C thật, ở đây nhận sẵn như hằng số):
// true/false (<stdbool.h>), NULL (<stddef.h>, con trỏ null = 0).
const STD_CONSTANTS = new Map([['true', 1], ['false', 0], ['NULL', 0]]);

// ===========================================================================
// TIỀN XỬ LÝ — xử lý theo dòng để GIỮ NGUYÊN số dòng (lỗi báo đúng dòng C gốc)
// ===========================================================================

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Bỏ comment // và /* */ nhưng giữ nguyên số dòng: ký tự trong comment
// thành khoảng trắng, ký tự xuống dòng giữ nguyên. Không chạm // hay /*
// nằm trong chuỗi "..." / ký tự '...'.
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code'; // code | line | block | str | chr
  while (i < n) {
    const ch = src[i];
    const nx = src[i + 1];
    if (state === 'code') {
      if (ch === '/' && nx === '/') { state = 'line'; out += '  '; i += 2; continue; }
      if (ch === '/' && nx === '*') { state = 'block'; out += '  '; i += 2; continue; }
      if (ch === '"') { state = 'str'; out += ch; i++; continue; }
      if (ch === "'") { state = 'chr'; out += ch; i++; continue; }
      out += ch; i++; continue;
    }
    if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += ch; i++; continue; }
      out += ' '; i++; continue;
    }
    if (state === 'block') {
      if (ch === '*' && nx === '/') { state = 'code'; out += '  '; i += 2; continue; }
      out += (ch === '\n' ? '\n' : ' '); i++; continue;
    }
    if (state === 'str' || state === 'chr') {
      const close = state === 'str' ? '"' : "'";
      out += ch;
      if (ch === '\\' && i + 1 < n) { out += src[i + 1]; i += 2; continue; }
      if (ch === close) state = 'code';
      i++; continue;
    }
  }
  return out;
}

// Giá trị #define mà chứa toán tử thì bọc trong (...) để khi thay thế vào
// giữa biểu thức không sai thứ tự ưu tiên (vd X=1+2, dùng `a*X` -> `a*(1+2)`).
function wrapDefineValue(v) {
  const s = v.trim();
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) return s; // định danh
  if (/^-?(0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+(\.[0-9]*)?)([uUlL]*)$/.test(s)) return s; // số
  if (/^'([^'\\]|\\.)'$/.test(s) || /^"(?:[^"\\]|\\.)*"$/.test(s)) return s; // ký tự / chuỗi
  if (s.startsWith('(') && s.endsWith(')') && parensMatch(s)) return s;
  if (/[+\-*\/%<>&|^?:]/.test(s)) return `(${s})`;
  return s;
}

function parensMatch(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0 && i !== s.length - 1) return false;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

// Thay tên #define bằng giá trị trong 1 dòng code (chỉ thay toàn từ, không
// chạm chuỗi "..." / ký tự '...'). Lặp để #define lồng nhau cũng thay được.
// Macro hàm: thay lời gọi NAME(a, b) bằng thân macro sau khi thế đối số
// (mỗi đối số bọc trong ngoặc). `disabled` là tập macro đang mở rộng trong
// chính thân nó (chống đệ quy vô hạn: macro không tự mở rộng chính mình).
function substituteDefines(line, defines, funcDefines = {}, errors = null, lineNo = 0, disabled = new Set()) {
  const names = Object.keys(defines);
  const funcNames = Object.keys(funcDefines);
  if (!names.length && !funcNames.length) return line;
  const parts = line.split(/('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g);
  for (let p = 0; p < parts.length; p += 2) {
    let seg = parts[p];
    for (let iter = 0; iter < 8; iter++) {
      let changed = false;
      for (const name of names) {
        const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g');
        const next = seg.replace(re, defines[name]);
        if (next !== seg) { seg = next; changed = true; }
      }
      for (const name of funcNames) {
        if (disabled.has(name)) continue;
        const next = expandFuncMacro(seg, name, funcDefines[name], defines, funcDefines, errors, lineNo, disabled);
        if (next !== seg) { seg = next; changed = true; }
      }
      if (!changed) break;
    }
    parts[p] = seg;
  }
  return parts.join('');
}

// Mở rộng mọi lời gọi macro hàm NAME(...) trong seg. Trả seg mới (giữ
// nguyên những chỗ không phải lời gọi: tên đứng 1 mình, thiếu ngoặc,
// sai số đối số — lỗi sai số đối số được ghi vào errors).
function expandFuncMacro(seg, name, macro, defines, funcDefines, errors, lineNo, disabled) {
  const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(seg)) !== null) {
    let j = m.index + m[0].length;
    while (j < seg.length && /\s/.test(seg[j])) j++;
    if (seg[j] !== '(') continue; // tên đứng 1 mình: không phải lời gọi
    const parsed = readMacroArgs(seg, j);
    if (!parsed) {
      if (errors) errors.push({ line: lineNo, message: `lời gọi macro ${name} thiếu dấu )` });
      break;
    }
    if (parsed.args.length !== macro.params.length) {
      if (errors) errors.push({ line: lineNo, message: `macro ${name} cần ${macro.params.length} đối số, đã cho ${parsed.args.length}` });
      continue; // để nguyên, trình phân tích sẽ báo tiếp
    }
    let body = macro.body;
    for (let k = 0; k < macro.params.length; k++) {
      const param = macro.params[k];
      body = body.replace(new RegExp(`\\b${escapeRegExp(param)}\\b`, 'g'), () => `(${parsed.args[k]})`);
    }
    // Mở rộng thân (macro này bị vô hiệu trong chính thân nó).
    const newDisabled = new Set(disabled);
    newDisabled.add(name);
    body = substituteDefines(body, defines, funcDefines, errors, lineNo, newDisabled);
    if (errors && new RegExp(`\\b${escapeRegExp(name)}\\b\\s*\\(`).test(body)) {
      errors.push({ line: lineNo, message: `macro ${name} tự gọi chính mình (đệ quy macro không được phép)` });
    }
    out += seg.slice(last, m.index) + body;
    last = parsed.endIndex;
    re.lastIndex = parsed.endIndex;
  }
  out += seg.slice(last);
  return out;
}

// Đọc danh sách đối số bắt đầu từ '(' tại seg[idx]. Trả {args, endIndex}
// (endIndex là vị trí ngay sau ')'), hoặc null nếu ngoặc không cân bằng.
// Dấu phẩy trong chuỗi/ký tự hoặc trong ngoặc lồng không tách đối số.
function readMacroArgs(seg, idx) {
  const args = [];
  let depth = 0;
  let cur = '';
  let inStr = null;
  for (let i = idx; i < seg.length; i++) {
    const ch = seg[i];
    if (inStr) {
      cur += ch;
      if (ch === '\\' && i + 1 < seg.length) cur += seg[++i];
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; cur += ch; continue; }
    if (ch === '(') { depth++; if (depth > 1) cur += ch; continue; }
    if (ch === ')') {
      depth--;
      if (depth === 0) {
        if (args.length === 0 && cur.trim() === '') return { args: [], endIndex: i + 1 };
        args.push(cur.trim());
        return { args, endIndex: i + 1 };
      }
      cur += ch; continue;
    }
    if (ch === ',' && depth === 1) { args.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  return null;
}

// --- Tính giá trị biểu thức hằng số đơn giản (dùng cho _XTAL_FREQ, #if,
// kích thước mảng, giá trị case). Trả về số nguyên, hoặc null nếu không
// tính được (vd còn tên chưa define). ---
function evalConstString(str, defines, funcDefines = {}) {
  let s = String(str);
  // defined(TÊN) / defined TÊN -> 1 hoặc 0 (macro hàm cũng tính là đã define)
  const isDefined = (n) => (n in defines) || (n in funcDefines);
  s = s.replace(/defined\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g,
    (_, n) => (isDefined(n) ? '1' : '0'));
  s = s.replace(/defined\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    (_, n) => (isDefined(n) ? '1' : '0'));
  s = substituteDefines(s, defines, funcDefines);
  const tokens = tokenizeConstExpr(s);
  if (!tokens) return null;
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  function parseOr() {
    let v = parseAnd();
    while (peek() === '||') { next(); const r = parseAnd(); if (v === null || r === null) return null; v = (v || r) ? 1 : 0; }
    return v;
  }
  function parseAnd() {
    let v = parseBitOr();
    while (peek() === '&&') { next(); const r = parseBitOr(); if (v === null || r === null) return null; v = (v && r) ? 1 : 0; }
    return v;
  }
  function parseBitOr() {
    let v = parseBitXor();
    while (peek() === '|') { next(); const r = parseBitXor(); if (v === null || r === null) return null; v = v | r; }
    return v;
  }
  function parseBitXor() {
    let v = parseBitAnd();
    while (peek() === '^') { next(); const r = parseBitAnd(); if (v === null || r === null) return null; v = v ^ r; }
    return v;
  }
  function parseBitAnd() {
    let v = parseEq();
    while (peek() === '&') { next(); const r = parseEq(); if (v === null || r === null) return null; v = v & r; }
    return v;
  }
  function parseEq() {
    let v = parseRel();
    while (peek() === '==' || peek() === '!=') {
      const op = next(); const r = parseRel();
      if (v === null || r === null) return null;
      v = op === '==' ? (v === r ? 1 : 0) : (v !== r ? 1 : 0);
    }
    return v;
  }
  function parseRel() {
    let v = parseShift();
    while (peek() === '<' || peek() === '>' || peek() === '<=' || peek() === '>=') {
      const op = next(); const r = parseShift();
      if (v === null || r === null) return null;
      v = op === '<' ? (v < r ? 1 : 0) : op === '>' ? (v > r ? 1 : 0)
        : op === '<=' ? (v <= r ? 1 : 0) : (v >= r ? 1 : 0);
    }
    return v;
  }
  function parseShift() {
    let v = parseAdd();
    while (peek() === '<<' || peek() === '>>') {
      const op = next(); const r = parseAdd();
      if (v === null || r === null) return null;
      v = op === '<<' ? v << r : v >> r;
    }
    return v;
  }
  function parseAdd() {
    let v = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = next(); const r = parseMul();
      if (v === null || r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseMul() {
    let v = parseUnary();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next(); const r = parseUnary();
      if (v === null || r === null) return null;
      if (op === '*') v = v * r;
      else if (op === '/') { if (r === 0) return null; v = Math.trunc(v / r); }
      else { if (r === 0) return null; v = v % r; }
    }
    return v;
  }
  function parseUnary() {
    const t = peek();
    if (t === '-') { next(); const v = parseUnary(); return v === null ? null : -v; }
    if (t === '+') { next(); return parseUnary(); }
    if (t === '~') { next(); const v = parseUnary(); return v === null ? null : ~v; }
    if (t === '!') { next(); const v = parseUnary(); return v === null ? null : (v ? 0 : 1); }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = next();
    if (typeof t === 'number') return Math.trunc(t);
    if (t === '(') {
      const v = parseOr();
      if (next() !== ')') return null;
      return v;
    }
    return null; // còn định danh lạ, chuỗi, ... -> không tính được
  }
  const result = parseOr();
  if (pos !== tokens.length) return null;
  return result;
}

// Tách biểu thức hằng thành token (số -> number, toán tử/dấu ngoặc -> chuỗi).
// Trả null nếu gặp ký tự lạ.
function tokenizeConstExpr(s) {
  const tokens = [];
  let i = 0;
  const ops = ['<<', '>>', '<=', '>=', '==', '!=', '&&', '||'];
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "'") {
      const m = s.slice(i).match(/^'(\\.|[^'\\])'/);
      if (!m) return null;
      tokens.push(unescapeChar(m[1]));
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let m = s.slice(i).match(/^0[xX][0-9a-fA-F]+[uUlL]*/);
      if (m) { tokens.push(parseInt(m[0].replace(/[uUlL]+$/, ''), 16)); i += m[0].length; continue; }
      m = s.slice(i).match(/^0[bB][01]+[uUlL]*/);
      if (m) { tokens.push(parseInt(m[0].replace(/[uUlL]+$/, '').slice(2), 2)); i += m[0].length; continue; }
      m = s.slice(i).match(/^[0-9]+(\.[0-9]*)?([eE][+-]?[0-9]+)?[uUlL]*/);
      if (m) { tokens.push(Number(m[0].replace(/[uUlL]+$/, ''))); i += m[0].length; continue; }
      return null;
    }
    let matched = false;
    for (const op of ops) {
      if (s.startsWith(op, i)) { tokens.push(op); i += op.length; matched = true; break; }
    }
    if (matched) continue;
    if ('+-*/%<>&|^!~()'.includes(ch)) { tokens.push(ch); i++; continue; }
    return null; // định danh còn sót, chuỗi, ... -> không tính được
  }
  return tokens;
}

// Giải mã 1 ký tự escape trong '...' thành mã ký tự (vd '\n' -> 10).
function unescapeChar(body) {
  if (body.length === 1) return body.charCodeAt(0);
  if (body[0] !== '\\') return body.charCodeAt(0);
  const e = body[1];
  switch (e) {
    case 'n': return 10;
    case 't': return 9;
    case 'r': return 13;
    case '0': return 0;
    case 'a': return 7;
    case 'b': return 8;
    case 'f': return 12;
    case 'v': return 11;
    case '\\': return 92;
    case "'": return 39;
    case '"': return 34;
    case 'x': {
      const hex = body.slice(2);
      const v = parseInt(hex, 16);
      return Number.isNaN(v) ? 0 : v;
    }
    default: {
      if (/[0-7]/.test(e)) {
        const v = parseInt(body.slice(1), 8);
        return Number.isNaN(v) ? 0 : v;
      }
      return e.charCodeAt(0);
    }
  }
}

// Giải mã nội dung chuỗi "..." (đã bỏ dấu ngoặc) thành giá trị thật.
function unescapeString(body) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') { out += body[i]; continue; }
    const e = body[i + 1];
    if (e === undefined) { out += '\\'; break; }
    if (e === 'x') {
      const m = body.slice(i + 2).match(/^[0-9a-fA-F]+/);
      if (m) { out += String.fromCharCode(parseInt(m[0], 16)); i += 1 + m[0].length; continue; }
      out += 'x'; i++; continue;
    }
    if (/[0-7]/.test(e)) {
      const m = body.slice(i + 1).match(/^[0-7]{1,3}/);
      out += String.fromCharCode(parseInt(m[0], 8)); i += m[0].length; continue;
    }
    switch (e) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case '0': out += '\0'; break;
      case 'a': out += '\x07'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      default: out += e; break;
    }
    i++;
  }
  return out;
}

// Tiền xử lý: trả {code, errors, defines, xtalFreq}.
// code giữ nguyên số dòng với source gốc (dòng directive / dòng bị #if loại
// thành dòng trống) để lexer/parser báo lỗi đúng dòng C gốc.
export function preprocessC(source) {
  const errors = [];
  const defines = {};
  const funcDefines = {}; // macro hàm: TÊN -> {params, body}
  const noComment = stripComments(String(source));
  const lines = noComment.split('\n');
  const out = [];
  // Ngăn xếp #if: {parentActive, active, taken, seenElse, line}
  const condStack = [];
  const isActive = () => condStack.every((f) => f.active);

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    // Nối dòng tiếp nối bằng '\' ở cuối (macro nhiều dòng): giữ số dòng
    // bằng cách biến các dòng đã nối thành dòng trống.
    let line = lines[i];
    while (line.endsWith('\\') && i + 1 < lines.length) {
      line = line.slice(0, -1) + lines[i + 1];
      i++;
      lines[i] = '';
    }
    const trimmed = line.trim();
    const dirMatch = trimmed.match(/^#\s*([A-Za-z]+)\b\s*(.*)$/);
    if (dirMatch) {
      const dir = dirMatch[1].toLowerCase();
      const rest = dirMatch[2] || '';
      // --- Nhóm điều kiện: xử lý cả khi nhánh ngoài đang tắt (để đếm lồng) ---
      if (dir === 'ifdef' || dir === 'ifndef' || dir === 'if') {
        const parentActive = isActive();
        let cond = false;
        if (parentActive) {
          if (dir === 'ifdef' || dir === 'ifndef') {
            const nm = (rest.trim().split(/\s+/)[0] || '');
            cond = dir === 'ifdef' ? ((nm in defines) || (nm in funcDefines)) : !((nm in defines) || (nm in funcDefines));
          } else {
            const v = evalConstString(rest, defines, funcDefines);
            cond = v !== null && v !== 0;
          }
        }
        condStack.push({
          parentActive, active: parentActive && cond,
          taken: parentActive && cond, seenElse: false, line: lineNo,
        });
        out.push('');
        continue;
      }
      if (dir === 'elif') {
        const top = condStack[condStack.length - 1];
        if (!top) {
          errors.push({ line: lineNo, message: 'thừa #elif (không có #if tương ứng)' });
          out.push(''); continue;
        }
        if (top.seenElse) {
          errors.push({ line: lineNo, message: '#elif đặt sau #else' });
          top.active = false; out.push(''); continue;
        }
        let cond = false;
        if (top.parentActive && !top.taken) {
          const v = evalConstString(rest, defines, funcDefines);
          cond = v !== null && v !== 0;
        }
        top.active = top.parentActive && !top.taken && cond;
        if (top.active) top.taken = true;
        out.push(''); continue;
      }
      if (dir === 'else') {
        const top = condStack[condStack.length - 1];
        if (!top) {
          errors.push({ line: lineNo, message: 'thừa #else (không có #if tương ứng)' });
          out.push(''); continue;
        }
        if (top.seenElse) errors.push({ line: lineNo, message: 'trùng #else' });
        top.seenElse = true;
        top.active = top.parentActive && !top.taken;
        top.taken = true;
        out.push(''); continue;
      }
      if (dir === 'endif') {
        if (!condStack.length) {
          errors.push({ line: lineNo, message: 'thừa #endif (không có #if tương ứng)' });
        } else condStack.pop();
        out.push(''); continue;
      }
      // --- Các directive còn lại: chỉ có hiệu lực khi nhánh đang bật ---
      if (!isActive()) { out.push(''); continue; }
      if (dir === 'define') {
        const m = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/s);
        if (!m) {
          errors.push({ line: lineNo, message: '#define không hiểu' });
          out.push(''); continue;
        }
        const name = m[1];
        const afterName = rest.slice(name.length);
        if (afterName.startsWith('(')) {
          // Macro hàm: #define TÊN(p1, p2) thân — '(' phải dính liền tên
          // (không có khoảng trắng giữa tên và '(' mới tính là macro hàm;
          // `#define X (1+2)` thì không).
          const closeIdx = afterName.indexOf(')');
          if (closeIdx === -1) {
            errors.push({ line: lineNo, message: `#define ${name} thiếu dấu )` });
            out.push(''); continue;
          }
          const paramList = afterName.slice(1, closeIdx).trim();
          const params = paramList === '' ? [] : paramList.split(',').map((x) => x.trim());
          const body = afterName.slice(closeIdx + 1).trim();
          if (params.includes('...')) {
            errors.push({ line: lineNo, message: `macro ${name} biến đối (...) chưa hỗ trợ` });
            out.push(''); continue;
          }
          if (params.some((x) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(x))) {
            errors.push({ line: lineNo, message: `#define ${name}: tham số macro không hợp lệ` });
            out.push(''); continue;
          }
          // Toán tử # (chuỗi hoá) và ## (nối token) chưa hỗ trợ — kiểm tra
          // ngoài chuỗi/ký tự (dấu # trong "..." không tính).
          const bodyNoStr = body.split(/('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g).filter((_, k) => k % 2 === 0).join('');
          if (bodyNoStr.includes('#')) {
            errors.push({ line: lineNo, message: `macro ${name} dùng #/## (chưa hỗ trợ)` });
            out.push(''); continue;
          }
          funcDefines[name] = { params, body };
          out.push(''); continue;
        }
        const value = (m[2] || '').trim();
        defines[name] = value === '' ? '1' : wrapDefineValue(value);
        out.push(''); continue;
      }
      if (dir === 'undef') {
        const nm = (rest.trim().split(/\s+/)[0] || '');
        if (nm) { delete defines[nm]; delete funcDefines[nm]; }
        out.push(''); continue;
      }
      if (dir === 'include') { out.push(''); continue; } // <xc.h> hay khác: bỏ qua
      if (dir === 'pragma') { out.push(''); continue; } // #pragma config: bỏ qua
      if (dir === 'error') {
        errors.push({ line: lineNo, message: (rest.trim() || '#error') });
        out.push(''); continue;
      }
      if (dir === 'warning') { out.push(''); continue; }
      out.push(''); continue; // directive lạ: bỏ qua lặng
    }
    // Dòng code thường: nhánh #if đang tắt -> thành dòng trống (giữ số dòng)
    if (!isActive()) { out.push(''); continue; }
    out.push(substituteDefines(line, defines, funcDefines, errors, lineNo));
  }
  if (condStack.length) {
    const f = condStack[condStack.length - 1];
    errors.push({ line: f.line, message: '#if chưa có #endif' });
  }
  // _XTAL_FREQ: tính từ giá trị define (đã mở rộng các define khác)
  let xtalFreq = DEFAULT_XTAL_FREQ;
  if ('_XTAL_FREQ' in defines) {
    const v = evalConstString(defines['_XTAL_FREQ'], defines, funcDefines);
    if (v !== null && Number.isFinite(v) && v > 0) xtalFreq = Math.trunc(v);
  }
  return { code: out.join('\n'), errors, defines, xtalFreq };
}

// ===========================================================================
// LEXER — tách token, mỗi token có line = dòng C gốc
// ===========================================================================

// Token: {type, value, line}
//   type 'num': value là số (JS number), kèm raw (chuỗi gốc) và isFloat
//   type 'char': value là mã ký tự (vd 'A' -> 65)
//   type 'str': value là chuỗi đã giải escape
//   type 'ident' | 'keyword': value là tên / từ khoá
//   type 'op': value là toán tử / dấu câu
//   type 'eof': cuối file
const OPERATORS = [
  '<<=', '>>=', '...', '++', '--', '->', '<=', '>=', '==', '!=', '&&',
  '||', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  ';', ',', '(', ')', '{', '}', '[', ']', ':', '?', '.', '=',
  '+', '-', '*', '/', '%', '<', '>', '!', '~', '&', '|', '^', '#',
];

function isIdentStart(ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}
function isIdentChar(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}
function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

export function tokenizeC(code) {
  const tokens = [];
  const errors = [];
  let i = 0;
  let line = 1;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') { i++; continue; }
    // Định danh / từ khoá
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentChar(code[j])) j++;
      const word = code.slice(i, j);
      tokens.push({ type: KEYWORDS.has(word) ? 'keyword' : 'ident', value: word, line });
      i = j;
      continue;
    }
    // Số: 0x.., 0b.., 0.., thập phân, số thực (1.5, .5, 1e3)
    if (isDigit(ch) || (ch === '.' && isDigit(code[i + 1] || ''))) {
      const startLine = line;
      const rest = code.slice(i);
      let m = rest.match(/^0[xX][0-9a-fA-F]+[uUlL]*/);
      if (m) {
        const suffix = (m[0].match(/[uUlL]+$/) || [''])[0];
        tokens.push({ type: 'num', value: parseInt(m[0].replace(/[uUlL]+$/, ''), 16), raw: m[0], isFloat: false, isHex: true, isLong: /l/i.test(suffix), isUnsigned: /u/i.test(suffix), line: startLine });
        i += m[0].length;
        continue;
      }
      m = rest.match(/^0[bB][01]+[uUlL]*/);
      if (m) {
        const suffix = (m[0].match(/[uUlL]+$/) || [''])[0];
        const digits = m[0].replace(/[uUlL]+$/, '').slice(2);
        tokens.push({ type: 'num', value: parseInt(digits, 2), raw: m[0], isFloat: false, isBinary: true, isLong: /l/i.test(suffix), isUnsigned: /u/i.test(suffix), line: startLine });
        i += m[0].length;
        continue;
      }
      m = rest.match(/^(?:[0-9]+\.[0-9]*|\.[0-9]+|[0-9]+)(?:[eE][+-]?[0-9]+)?[uUlLfF]*/);
      if (m) {
        const raw = m[0];
        const clean = raw.replace(/[uUlLfF]+$/, '');
        const isFloat = /[.eE]/.test(clean) || /[fF]$/.test(raw);
        const suffix = (raw.match(/[uUlLfF]+$/) || [''])[0];
        let value;
        if (/^0[0-9]+$/.test(clean) && !/[.eE]/.test(clean)) {
          // Số bát phân (0..); chứa 8/9 thì đọc như thập phân cho đỡ gắt
          value = /^[0-7]+$/.test(clean.slice(1)) ? parseInt(clean, 8) : parseInt(clean, 10);
        } else {
          value = isFloat ? parseFloat(clean) : parseInt(clean, 10);
        }
        if (Number.isNaN(value)) {
          errors.push({ line: startLine, message: `số không hợp lệ "${raw}"` });
        } else {
          tokens.push({ type: 'num', value, raw, isFloat, isOctal: /^0[0-9]+$/.test(clean) && !/[.eE]/.test(clean), isLong: /l/i.test(suffix), isUnsigned: /u/i.test(suffix), line: startLine });
        }
        i += raw.length;
        continue;
      }
      errors.push({ line: startLine, message: `số không hợp lệ "${rest.slice(0, 8)}"` });
      i++;
      continue;
    }
    // Ký tự 'A', '\n', '\0', '\x41'
    if (ch === "'") {
      const startLine = line;
      let j = i + 1;
      let body = '';
      let closed = false;
      while (j < n) {
        const c = code[j];
        if (c === '\n') break;
        if (c === '\\' && j + 1 < n) { body += code.slice(j, j + 2); j += 2; continue; }
        if (c === "'") { closed = true; j++; break; }
        body += c; j++;
      }
      if (!closed) {
        errors.push({ line: startLine, message: 'ký tự chưa đóng' });
        i = j;
        continue;
      }
      // Ký tự nhiều chữ ('AB') thì lấy chữ đầu — đủ cho code lab
      let value = 0;
      if (body.length > 0) {
        if (body[0] === '\\') {
          if (body[1] === 'x') {
            const hex = body.slice(2).match(/^[0-9a-fA-F]+/);
            value = hex ? parseInt(hex[0], 16) : 0;
          } else if (/[0-7]/.test(body[1] || '')) {
            const oct = body.slice(1).match(/^[0-7]{1,3}/);
            value = oct ? parseInt(oct[0], 8) : 0;
          } else {
            value = unescapeChar(body.slice(0, 2));
          }
        } else {
          value = body.charCodeAt(0);
        }
      }
      tokens.push({ type: 'char', value, line: startLine });
      i = j;
      continue;
    }
    // Chuỗi "..."
    if (ch === '"') {
      const startLine = line;
      let j = i + 1;
      let body = '';
      let closed = false;
      while (j < n) {
        const c = code[j];
        if (c === '\n') break;
        if (c === '\\' && j + 1 < n) { body += code.slice(j, j + 2); j += 2; continue; }
        if (c === '"') { closed = true; j++; break; }
        body += c; j++;
      }
      if (!closed) {
        errors.push({ line: startLine, message: 'chuỗi chưa đóng' });
        i = j;
        continue;
      }
      tokens.push({ type: 'str', value: unescapeString(body), line: startLine });
      i = j;
      continue;
    }
    // Toán tử / dấu câu (dài trước, ngắn sau)
    let matched = false;
    for (const op of OPERATORS) {
      if (code.startsWith(op, i)) {
        tokens.push({ type: 'op', value: op, line });
        i += op.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    // Ký tự lạ
    errors.push({ line, message: `ký tự lạ "${ch}"` });
    i++;
  }
  // Nối chuỗi kề nhau (C chuẩn, translation phase 6): "a" "b" -> "ab".
  // Lexer đã bỏ khoảng trắng/comment nên 2 token 'str' liên tiếp trong
  // dòng token chính là 2 chuỗi kề nhau trong code gốc (kể cả khi chúng
  // ở 2 dòng khác nhau hoặc có comment xen giữa). Giữ line của chuỗi đầu.
  const merged = [];
  for (const tk of tokens) {
    const prev = merged[merged.length - 1];
    if (tk.type === 'str' && prev && prev.type === 'str') prev.value += tk.value;
    else merged.push(tk);
  }
  merged.push({ type: 'eof', value: '', line });
  return { tokens: merged, errors };
}

// Tính giá trị biểu thức hằng từ node AST (dùng cho kích thước mảng và
// giá trị case). Trả số nguyên, hoặc null nếu không phải hằng số.
// Kiểu của literal số theo luật C (int 16-bit, long 32-bit trên PIC16):
// - hậu tố L -> long, UL/LU -> ulong, U -> uint (vừa 16-bit) hoặc ulong.
// - không hậu tố: thập phân -> int (vừa 32767), rồi long, rồi ulong;
//   hex/bát phân/nhị phân -> int, uint, long, rồi ulong.
// (XC8 thật cũng vậy, với long = 32-bit trên PIC16; long long cũng 32-bit.)
function numLiteralType(t) {
  const v = t.value;
  if (t.isLong) return t.isUnsigned ? 'ulong' : 'long';
  if (t.isUnsigned) return v <= 0xffff ? 'uint' : 'ulong';
  if (t.isHex || t.isOctal || t.isBinary) {
    if (v <= 0x7fff) return 'int';
    if (v <= 0xffff) return 'uint';
    if (v <= 0x7fffffff) return 'long';
    return 'ulong';
  }
  if (v <= 0x7fff) return 'int';
  if (v <= 0x7fffffff) return 'long';
  return 'ulong';
}

function evalConstExpr(node, structs = new Map()) {
  if (!node) return null;
  switch (node.kind) {
    case 'num': return Math.trunc(node.value);
    case 'comma': return evalConstExpr(node.right, structs); // (a, b) -> b
    case 'unary': {
      const v = evalConstExpr(node.expr, structs);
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
      const a = evalConstExpr(node.left, structs);
      const b = evalConstExpr(node.right, structs);
      if (a === null || b === null) return null;
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? null : Math.trunc(a / b);
        case '%': return b === 0 ? null : a % b;
        case '<<': return a << b;
        // >> : a >= 0 thì dịch logic (đúng cho hằng unsigned long, vd
        // 0xFFFFFFFF >> 8 = 0xFFFFFF); a < 0 thì dịch số học như C.
        // Lưu ý: tính hằng ở đây theo ngữ nghĩa 32-bit (phép dịch của JS
        // cũng 32-bit); giá trị vượt 32-bit không dùng được làm case /
        // kích thước mảng nên không ảnh hưởng.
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
    case 'sizeof': {
      // Chỉ tính được sizeof(kiểu) ở đây (không có thông tin biến/mảng).
      if (node.sizeofType) {
        if (node.pointer) return 2;
        const w = { void: 1, char: 1, uchar: 1, int: 2, uint: 2, long: 4, ulong: 4 }[node.sizeofType];
        if (w !== undefined) return node.arraySize ? w * node.arraySize : w;
        // sizeof(struct/union): tra bảng struct (vd sizeof(struct Point)).
        if (typeof node.sizeofType === 'string'
          && (node.sizeofType.startsWith('struct:') || node.sizeofType.startsWith('union:'))) {
          const info = structs.get(node.sizeofType.slice(node.sizeofType.indexOf(':') + 1));
          if (info) return node.arraySize ? info.size * node.arraySize : info.size;
        }
        return null;
      }
      return null;
    }
    default: return null;
  }
}

// ===========================================================================
// PARSER — đệ quy xuống, ra AST theo hợp đồng ở đầu file
// ===========================================================================

class CError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
    this.message = message;
  }
}

const ASSIGN_OPS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=',
]);

// Mức ưu tiên toán tử hai ngôi, từ thấp tới cao (không tính gán và ?:)
const BINARY_LEVELS = [
  ['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='],
  ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%'],
];

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
    // Bảng typedef do người dùng định nghĩa: tên -> {type, pointer,
    // isArray, arraySize}. Tra trong isTypeStart/parseType (như
    // TYPE_ALIASES nhưng do code định nghĩa, không phải kiểu chuẩn).
    this.typedefs = new Map();
    // Hằng enum do người dùng định nghĩa: tên -> giá trị số. Tra trong
    // parsePrimary (thành literal số, như STD_CONSTANTS).
    this.enumConsts = new Map();
    // Bảng struct/union do người dùng định nghĩa: tag -> {tag, isUnion,
    // members: [{name, type, width, offset, isPointer, isArray, arraySize,
    // dims, elemWidth, elemSigned}], size}. Kiểu struct trong AST là chuỗi
    // 'struct:Tag' / 'union:Tag' (xem parseStructSpec).
    this.structs = new Map();
    this.structAnon = 0; // đếm struct/union không tên (đặt tag __anon0...)
    // Thông tin typedef vừa được parseType giải quyết (chỉ có nghĩa ngay
    // sau 1 lần gọi parseType, trước khi có parseType khác chen vào):
    // {pointer, isArray, arraySize} | null. Bên khai báo biến phải chụp
    // lại ngay sau parseType rồi truyền xuống parseDeclarator (không đọc
    // trực tiếp vì parseInitializer có thể gọi parseType khác làm sai lệch).
    this._typedefInfo = null;
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  next() {
    const t = this.tokens[this.pos];
    if (this.pos < this.tokens.length - 1) this.pos++;
    return t;
  }
  err(tok, message) {
    return new CError(tok.line, message);
  }
  checkOp(v) {
    const t = this.peek();
    return t.type === 'op' && t.value === v;
  }
  matchOp(v) {
    if (this.checkOp(v)) { this.next(); return true; }
    return false;
  }
  expectOp(v, message) {
    if (this.checkOp(v)) return this.next();
    throw this.err(this.peek(), message || `thiếu dấu ${v}`);
  }
  // Thiếu ';' thì báo ở dòng câu lệnh vừa kết thúc (token ngay trước đó),
  // chứ không phải dòng của token kế tiếp — vd `x = 2` ở dòng 3 mà thiếu
  // ';' thì lỗi phải là dòng 3, dù `PORTB` nằm ở dòng 4.
  expectSemicolon() {
    if (this.checkOp(';')) return this.next();
    const prev = this.tokens[Math.max(0, this.pos - 1)];
    throw this.err(prev, 'thiếu dấu ;');
  }
  checkKw(v) {
    const t = this.peek();
    return t.type === 'keyword' && t.value === v;
  }
  matchKw(v) {
    if (this.checkKw(v)) { this.next(); return true; }
    return false;
  }
  expectKw(v, message) {
    if (this.checkKw(v)) return this.next();
    throw this.err(this.peek(), message || `thiếu từ khoá ${v}`);
  }
  expectIdent(message) {
    const t = this.peek();
    if (t.type === 'ident') return this.next();
    throw this.err(t, message || 'cần tên');
  }
  isTypeStart(tok) {
    return (tok.type === 'keyword'
      && (TYPE_KEYWORDS.has(tok.value) || QUALIFIERS.has(tok.value)
        || tok.value === 'enum' || tok.value === 'struct' || tok.value === 'union'))
      || (tok.type === 'ident' && (TYPE_ALIASES.has(tok.value) || this.typedefs.has(tok.value)));
  }

  // --- Chương trình ---
  parseProgram() {
    const decls = [];
    while (this.peek().type !== 'eof') {
      const ds = this.parseExternalDecl();
      decls.push(...ds);
    }
    return { kind: 'program', decls };
  }

  // Kiểu dữ liệu -> chuỗi 'void'|'char'|'uchar'|'int'|'uint'.
  // 'signed' bỏ qua; short/long/float/double -> lỗi. Tên kiểu chuẩn
  // (<stdint.h>/<stdbool.h>/<stddef.h>: uint16_t, bool, size_t, ...)
  // ánh xạ theo TYPE_ALIASES; tên typedef do người dùng định nghĩa thì
  // tra this.typedefs (đồng thời ghi _typedefInfo cho bên khai báo);
  // kiểu 32-bit -> lỗi rõ. 'enum' thì đọc specifier (tag + thân {...}
  // đăng ký hằng enum) rồi trả 'int' (enum trong C là số int).
  // Đặc tả struct/union: `struct Tag { ... }`, `struct Tag`, `struct {...}`.
  // Trả chuỗi kiểu 'struct:Tag' / 'union:Tag'. Định nghĩa được đăng ký vào
  // this.structs TRƯỚC khi parse thành viên để con trỏ tự tham chiếu được
  // (struct Node { struct Node *next; }). Thành viên pack chặt, không
  // padding (PIC không yêu cầu căn chỉnh). Bit-field chưa hỗ trợ: báo lỗi rõ.
  parseStructSpec(isUnion) {
    const kw = this.next(); // struct/union
    let tag = null;
    if (this.peek().type === 'ident') tag = this.next().value;
    if (!this.checkOp('{')) {
      // Tham chiếu: struct Tag; — phải đã định nghĩa trước.
      if (!tag) throw this.err(kw, 'struct không tên phải có thân {...}');
      if (!this.structs.has(tag)) {
        throw this.err(kw, `${isUnion ? 'union' : 'struct'} ${tag} chưa định nghĩa`);
      }
      return (isUnion ? 'union:' : 'struct:') + tag;
    }
    // Định nghĩa.
    this.next(); // {
    const finalTag = tag || `__anon${this.structAnon++}`;
    const info = { tag: finalTag, isUnion, members: [], size: 0 };
    this.structs.set(finalTag, info); // đăng ký trước (con trỏ tự tham chiếu)
    let offset = 0;
    let maxSize = 0;
    while (!this.checkOp('}')) {
      if (this.peek().type === 'eof') throw this.err(this.peek(), 'thiếu dấu }');
      // 1 dòng khai báo thành viên: <kiểu> <tên>[mảng] [, <tên>...] ;
      const mtype = this.parseType();
      const td = this._typedefInfo;
      while (true) {
        const pointer = this.parsePointerStars() + (td?.pointer || 0);
        const nameTok = this.expectIdent('cần tên trường (trong struct/union)');
        // Bit-field: tên : rộng — báo lỗi rõ (chưa hỗ trợ).
        if (this.checkOp(':')) {
          this.next(); // :
          const wExpr = this.parseAssign();
          const w = evalConstExpr(wExpr, this.structs);
          if (w === null || w < 0) throw this.err(wExpr, 'độ rộng bit-field phải là hằng số');
          throw this.err(nameTok, `bit-field chưa hỗ trợ (trường ${nameTok.value} : ${w}) — dùng int/char thay thế`);
        }
        // Mảng thành viên: int a[3], int m[2][3] (thành viên struct KHÔNG
        // được để trống kích thước trong C).
        let arrayDims = null;
        let isArray = false;
        while (this.matchOp('[')) {
          if (!arrayDims) { arrayDims = []; isArray = true; }
          if (this.matchOp(']')) {
            throw this.err(nameTok, `trường mảng ${nameTok.value} phải ghi rõ kích thước (không được [])`);
          }
          const sz = this.parseAssign();
          const v = evalConstExpr(sz, this.structs);
          if (v === null || v <= 0 || !Number.isFinite(v)) {
            throw this.err(sz, 'kích thước mảng phải là hằng số dương');
          }
          arrayDims.push(v);
          this.expectOp(']', 'thiếu dấu ]');
        }
        let arraySize = null;
        if (isArray) arraySize = arrayDims.reduce((a, b) => a * b, 1);
        else if (td?.isArray && pointer === 0) { isArray = true; arraySize = td.arraySize; arrayDims = td.arrayDims || null; }
        // Con trỏ (kể cả con trỏ tới mảng) chỉ rộng 2 byte.
        const elemW = this.memberElemWidth(mtype, pointer, finalTag, nameTok);
        const width = pointer > 0 ? 2 : (isArray ? elemW * (arraySize ?? 1) : elemW);
        const member = {
          name: nameTok.value, type: mtype, width,
          offset: isUnion ? 0 : offset,
          isPointer: pointer > 0, isArray,
          arraySize, dims: arrayDims,
          elemWidth: elemW, elemSigned: this.memberElemSigned(mtype, pointer),
        };
        if (info.members.some((m) => m.name === member.name)) {
          throw this.err(nameTok, `trường ${member.name} trùng tên trong ${isUnion ? 'union' : 'struct'} ${finalTag}`);
        }
        info.members.push(member);
        if (isUnion) maxSize = Math.max(maxSize, width);
        else offset += width;
        if (!this.matchOp(',')) break;
      }
      this.expectSemicolon();
    }
    this.expectOp('}', 'thiếu dấu }');
    info.size = isUnion ? maxSize : offset;
    return (isUnion ? 'union:' : 'struct:') + finalTag;
  }

  // Độ rộng (byte) của 1 phần tử kiểu mtype (chưa nhân số lượng mảng).
  // pointer > 0 -> con trỏ = 2. Struct chứa chính nó (không qua con trỏ)
  // là sai (kích thước vô hạn) -> báo lỗi rõ.
  memberElemWidth(mtype, pointer, selfTag, nameTok) {
    if (pointer > 0) return 2;
    if (mtype === 'char' || mtype === 'uchar') return 1;
    if (mtype === 'void') return 1;
    if (mtype === 'int' || mtype === 'uint') return 2;
    if (mtype === 'long' || mtype === 'ulong') return 4;
    if (typeof mtype === 'string' && (mtype.startsWith('struct:') || mtype.startsWith('union:'))) {
      const tag = mtype.slice(mtype.indexOf(':') + 1);
      if (tag === selfTag) {
        throw this.err(nameTok, `struct ${tag} không được chứa chính nó (chỉ được chứa con trỏ tới chính nó)`);
      }
      const info = this.structs.get(tag);
      if (!info) throw this.err(nameTok, `struct ${tag} chưa định nghĩa`);
      return info.size;
    }
    return 2;
  }

  memberElemSigned(mtype, pointer) {
    if (pointer > 0) return false;
    if (mtype === 'uchar' || mtype === 'uint' || mtype === 'ulong') return false;
    if (typeof mtype === 'string' && (mtype.startsWith('struct:') || mtype.startsWith('union:'))) return false;
    return true;
  }

  parseType() {
    this._typedefInfo = null;
    // Từ hạn định (const/static/volatile) có thể đứng ở bất cứ đâu trong
    // danh sách đặc tả kiểu (vd `static int x`, `int static x`): ghi lại
    // để bên khai báo biết (static cục bộ phải khởi tạo 1 lần duy nhất).
    this._lastQualifiers = { static: false, const: false, volatile: false };
    let unsigned = false;
    let base = null;
    let aliasType = null;
    let longCount = 0; // số lần gặp từ khoá 'long' (long / long long)
    while (true) {
      const t = this.peek();
      if (t.type === 'keyword' && QUALIFIERS.has(t.value)) {
        this._lastQualifiers[t.value] = true;
        this.next();
        continue;
      }
      if (t.type === 'keyword' && t.value === 'enum') {
        if (unsigned || base || aliasType || longCount > 0) {
          throw this.err(t, 'enum không dùng chung với unsigned/signed hay kiểu khác');
        }
        this.next(); // enum
        if (this.peek().type === 'ident') this.next(); // tên tag (tùy chọn)
        if (this.checkOp('{')) {
          this.next(); // {
          let val = 0;
          while (!this.checkOp('}')) {
            if (this.peek().type === 'eof') throw this.err(this.peek(), 'thiếu dấu }');
            const nameTok = this.expectIdent('cần tên hằng enum');
            if (this.matchOp('=')) {
              const e = this.parseAssign();
              const v = evalConstExpr(e, this.structs);
              if (v === null || !Number.isFinite(v)) throw this.err(e, 'giá trị enum phải là hằng số');
              val = v;
            }
            if (this.enumConsts.has(nameTok.value)) {
              throw this.err(nameTok, `hằng enum ${nameTok.value} đã định nghĩa`);
            }
            this.enumConsts.set(nameTok.value, val);
            val++;
            if (!this.matchOp(',')) break;
          }
          this.expectOp('}', 'thiếu dấu }');
        }
        aliasType = 'int';
        break;
      }
      if (t.type === 'keyword' && (t.value === 'struct' || t.value === 'union')) {
        if (unsigned || base || aliasType || longCount > 0) {
          throw this.err(t, `${t.value} không dùng chung với unsigned/signed hay kiểu khác`);
        }
        aliasType = this.parseStructSpec(t.value === 'union');
        break;
      }
      if (t.type === 'ident' && this.typedefs.has(t.value)) {
        if (unsigned || base || aliasType || longCount > 0) {
          throw this.err(t, `kiểu "${t.value}" không dùng chung với unsigned/signed hay kiểu khác`);
        }
        const td = this.typedefs.get(t.value);
        aliasType = td.type;
        this._typedefInfo = { pointer: td.pointer || 0, isArray: !!td.isArray, arraySize: td.arraySize ?? null };
        this.next();
        break;
      }
      if (t.type === 'ident' && TYPE_ALIASES.has(t.value)) {
        if (unsigned || base || aliasType) {
          throw this.err(t, `kiểu "${t.value}" không dùng chung với unsigned/signed hay kiểu khác`);
        }
        aliasType = TYPE_ALIASES.get(t.value);
        this.next();
        break;
      }
      if (t.type !== 'keyword') break;
      const v = t.value;
      if (v === 'unsigned') { unsigned = true; this.next(); continue; }
      if (v === 'signed') { this.next(); continue; }
      // long / long long: 32-bit (XC8 trên PIC16 định nghĩa long long cũng
      // là 32-bit, như long — không phải 64-bit như trên máy tính).
      if (v === 'long') { longCount++; this.next(); continue; }
      if (v === 'void' || v === 'char' || v === 'int') { base = v; this.next(); continue; }
      if (UNSUPPORTED_TYPES.has(v)) {
        throw this.err(t, `kiểu short/float chưa hỗ trợ (gặp "${v}")`);
      }
      break;
    }
    if (aliasType) return aliasType;
    if (!base && !unsigned && longCount === 0) {
      const t = this.peek();
      throw this.err(t, `kiểu dữ liệu không hiểu${t.type !== 'eof' ? ` "${t.value}"` : ''}`);
    }
    if (longCount > 0) {
      if (base === 'char' || base === 'void') {
        throw this.err(this.peek(), 'long không dùng chung với char/void');
      }
      return unsigned ? 'ulong' : 'long';
    }
    if (base === 'void') return 'void';
    if (base === 'char') return unsigned ? 'uchar' : 'char';
    return unsigned ? 'uint' : 'int'; // base 'int' hoặc chỉ 'unsigned'
  }

  parsePointerStars() {
    let count = 0;
    while (this.checkOp('*')) { this.next(); count++; }
    return count;
  }

  // Khai báo cấp cao nhất: định nghĩa hàm, khai báo mẫu, biến toàn cục,
  // typedef, extern, hoặc định nghĩa enum trần (enum {...};).
  // Trả về mảng (1 FuncDef, hoặc nhiều VarDecl nếu khai báo nhiều biến 1 dòng).
  parseExternalDecl() {
    if (this.matchOp(';')) return []; // dấu ; thừa ở cấp cao nhất: bỏ qua
    const t = this.peek();
    // typedef <kiểu> <tên> [kích thước]; — chỉ ghi bí danh, không tạo biến.
    if (t.type === 'keyword' && t.value === 'typedef') {
      this.next(); // typedef
      const type = this.parseType();
      const td = this._typedefInfo;
      const pointer = this.parsePointerStars() + (td?.pointer || 0);
      const nameTok = this.expectIdent('cần tên kiểu (sau typedef)');
      let isArray = false;
      let arraySize = null;
      let arrayDims = null;
      while (this.matchOp('[')) {
        if (!arrayDims) { arrayDims = []; isArray = true; }
        if (!this.matchOp(']')) {
          const sz = this.parseAssign();
          const v = evalConstExpr(sz, this.structs);
          if (v === null || v < 0 || !Number.isFinite(v)) {
            throw this.err(sz, 'kích thước mảng phải là hằng số');
          }
          arrayDims.push(v);
          this.expectOp(']', 'thiếu dấu ]');
        } else {
          throw this.err(nameTok, 'typedef mảng phải ghi đủ kích thước các chiều');
        }
      }
      if (isArray) arraySize = arrayDims.reduce((a, b) => a * b, 1);
      else if (td?.isArray) {
        isArray = true;
        arraySize = td.arraySize;
        arrayDims = td.arrayDims || null;
      }
      this.expectSemicolon();
      if (this.typedefs.has(nameTok.value)) {
        throw this.err(nameTok, `kiểu typedef ${nameTok.value} đã định nghĩa`);
      }
      this.typedefs.set(nameTok.value, { type, pointer, isArray, arraySize, arrayDims });
      return [];
    }
    // extern <kiểu> <tên>; — khai báo toàn cục không cấp phát riêng: nếu
    // cùng file có định nghĩa thật thì dùng slot của định nghĩa đó (codegen
    // bỏ qua khai báo extern), nếu không thì cấp phát như biến tạm định
    // nghĩa (khởi tạo 0) để code paste từ file khác vẫn chạy được.
    let isExtern = false;
    if (t.type === 'keyword' && t.value === 'extern') {
      this.next(); // extern
      isExtern = true;
    }
    // Hàm ngắt có thể viết từ hạn định TRƯỚC kiểu trả về:
    // `__interrupt void isr(void) { ... }` (ít gặp, XC8 vẫn nhận).
    let isr = this.parseIsrQualifier();
    const line = t.line;
    const type = this.parseType();
    const td = this._typedefInfo;
    // Khai báo trần (không có declarator): vd `enum Color {A,B};` hay
    // `int;` — hợp lệ trong C, chỉ là định nghĩa/đăng ký kiểu.
    if (this.checkOp(';')) {
      if (isr) throw this.err(t, '__interrupt chỉ dùng cho định nghĩa hàm, không dùng cho khai báo trần');
      this.next();
      return [];
    }
    // Dạng chuẩn: từ hạn định SAU kiểu trả về, trước tên hàm:
    // `void __interrupt() isr(void) { ... }`.
    if (!isr) isr = this.parseIsrQualifier();
    if (isr && this.checkOp(';')) {
      throw this.err(this.peek(), `'${isr.keyword}' là từ khóa dành riêng cho hàm ngắt, không dùng làm tên biến — đổi tên biến khác`);
    }
    const pointer = this.parsePointerStars() + (td?.pointer || 0);
    const nameTok = this.expectIdent('cần tên hàm hoặc tên biến');
    if (this.checkOp('(')) {
      // Hàm
      this.next(); // (
      const params = this.parseParams();
      if (this.matchOp(';')) {
        // Khai báo mẫu (prototype): body = null, codegen bỏ qua (nhưng giữ
        // field pointer để khỏi mất thông tin kiểu trả về là con trỏ).
        const proto = { kind: 'func', name: nameTok.value, returnType: type, params, body: null, line };
        if (pointer) proto.pointer = pointer;
        if (isr) { proto.isr = true; proto.isrPriority = isr.priority; }
        return [proto];
      }
      const body = this.parseBlock();
      const node = { kind: 'func', name: nameTok.value, returnType: type, params, body, line };
      if (pointer) node.pointer = pointer;
      if (isr) { node.isr = true; node.isrPriority = isr.priority; }
      return [node];
    }
    // Biến toàn cục: __interrupt không dùng cho biến.
    if (isr) throw this.err(nameTok, '__interrupt chỉ dùng cho định nghĩa hàm, không dùng cho biến');
    // Biến toàn cục (có thể nhiều biến 1 dòng: int a, b = 2;)
    const first = this.parseDeclaratorRest(type, nameTok, pointer, td);
    // extern có khởi tạo (extern int x = 5;) là định nghĩa thật trong C,
    // không phải khai báo extern.
    if (isExtern && !first.init) first.extern = true;
    const decls = [first];
    while (this.matchOp(',')) {
      const d = this.parseDeclarator(type, td);
      if (isExtern && !d.init) d.extern = true;
      decls.push(d);
    }
    this.expectSemicolon();
    return decls;
  }

  // Đọc 1 typedef ở bất cứ đâu (cấp file hoặc trong hàm): typedef <kiểu>
  // <tên> [kích thước]; — ghi bí danh rồi trả null (không phải câu lệnh).
  parseTypedefStmt() {
    this.next(); // typedef
    const type = this.parseType();
    const td = this._typedefInfo;
    const pointer = this.parsePointerStars() + (td?.pointer || 0);
    const nameTok = this.expectIdent('cần tên kiểu (sau typedef)');
    let isArray = false;
    let arraySize = null;
    let arrayDims = null;
    while (this.matchOp('[')) {
      if (!arrayDims) { arrayDims = []; isArray = true; }
      if (!this.matchOp(']')) {
        const sz = this.parseAssign();
        const v = evalConstExpr(sz, this.structs);
        if (v === null || v < 0 || !Number.isFinite(v)) {
          throw this.err(sz, 'kích thước mảng phải là hằng số');
        }
        arrayDims.push(v);
        this.expectOp(']', 'thiếu dấu ]');
      } else {
        throw this.err(nameTok, 'typedef mảng phải ghi đủ kích thước các chiều');
      }
    }
    if (isArray) arraySize = arrayDims.reduce((a, b) => a * b, 1);
    else if (td?.isArray) {
      isArray = true;
      arraySize = td.arraySize;
      arrayDims = td.arrayDims || null;
    }
    this.expectSemicolon();
    if (this.typedefs.has(nameTok.value)) {
      throw this.err(nameTok, `kiểu typedef ${nameTok.value} đã định nghĩa`);
    }
    this.typedefs.set(nameTok.value, { type, pointer, isArray, arraySize, arrayDims });
    return null;
  }

  // Từ hạn định hàm ngắt XC8: __interrupt[(high_priority|low_priority)]
  // hoặc interrupt (kiểu HI-TECH, XC8 vẫn nhận; cũng nhận ngoặc đơn tùy
  // chọn cho đồng nhất). Chỉ dùng trước tên hàm: sau kiểu trả về
  // (`void __interrupt() isr(void)`) hoặc trước kiểu trả về
  // (`__interrupt void isr(void)`). PIC16 chỉ có 1 vector nên mức ưu
  // tiên chỉ được nhận rồi bỏ qua (code PIC18 copy từ mạng vẫn biên dịch
  // được). Trả {priority, keyword} hoặc null nếu token hiện tại không
  // phải từ hạn định ngắt. Nội dung khác trong ngoặc -> lỗi rõ.
  parseIsrQualifier() {
    const t = this.peek();
    if (t.type !== 'ident' || (t.value !== '__interrupt' && t.value !== 'interrupt')) return null;
    this.next();
    let priority = null;
    if (this.checkOp('(')) {
      this.next();
      if (!this.checkOp(')')) {
        const p = this.expectIdent('cần high_priority hoặc low_priority trong __interrupt(...)');
        if (p.value !== 'high_priority' && p.value !== 'low_priority') {
          throw this.err(p, `__interrupt chỉ nhận (high_priority) hoặc (low_priority), không phải (${p.value})`);
        }
        priority = p.value;
      }
      this.expectOp(')', 'thiếu dấu ) sau __interrupt(...)');
    }
    return { priority, keyword: t.value };
  }

  parseParams() {
    // '(' đã được ăn. Trả [{name, type}] — name '' khi tham số không tên
    // (chỉ hợp lệ ở khai báo mẫu).
    const params = [];
    if (this.matchOp(')')) return params;
    if (this.checkKw('void')) {
      this.next();
      this.expectOp(')', 'thiếu dấu )');
      return params;
    }
    while (true) {
      if (this.checkOp('...')) throw this.err(this.peek(), 'tham số ... chưa hỗ trợ');
      const type = this.parseType();
      const td = this._typedefInfo;
      let pointer = this.parsePointerStars() + (td?.pointer || 0);
      let name = '';
      if (this.peek().type === 'ident') name = this.next().value;
      // Tham số mảng: void f(int a[]) hay f(int a[3]) hay f(int a[2][3]) —
      // C decay thành con trỏ tới phần tử đầu (với mảng nhiều chiều, con
      // trỏ trỏ tới HÀNG). (Trước đây chỉ nhận [] và không ghi pointer,
      // khiến a[i] trong thân hàm báo "a không phải mảng hay con trỏ".)
      // dims ghi lại các chiều (chiều đầu null khi []) để codegen tính
      // bước nhảy cho chỉ số thứ 2 trở đi; elemWidth = kích thước 1 hàng.
      let paramDims = null;
      while (this.matchOp('[')) {
        if (!paramDims) paramDims = [];
        if (!this.matchOp(']')) {
          const sz = this.parseAssign();
          const v = evalConstExpr(sz, this.structs);
          if (v === null || v < 0 || !Number.isFinite(v)) {
            throw this.err(sz, 'kích thước mảng phải là hằng số');
          }
          paramDims.push(v);
          this.expectOp(']', 'thiếu dấu ]');
        } else {
          paramDims.push(null);
        }
      }
      if (paramDims) pointer += 1;
      // Tham số kiểu mảng qua typedef (typedef int Arr[3]; void f(Arr a))
      // cũng decay thành con trỏ như C thật.
      if (td?.isArray) {
        pointer += 1;
        if (!paramDims) paramDims = td.arrayDims ? [...td.arrayDims] : null;
      }
      const p = { name, type };
      if (pointer) p.pointer = pointer;
      // dims: các chiều của tham số mảng (để codegen tính bước nhảy cho
      // chỉ số thứ 2 trở đi). elemWidth của tham số vẫn là độ rộng phần tử
      // gốc (vd int -> 2); kích thước 1 hàng suy ra từ dims.
      if (paramDims) p.dims = paramDims;
      params.push(p);
      if (this.matchOp(',')) continue;
      break;
    }
    this.expectOp(')', 'thiếu dấu )');
    return params;
  }

  // Một khai báo biến: tên đã đọc, còn [kích thước] và = khởi tạo.
  // td là thông tin typedef vừa giải quyết (null nếu kiểu thường): khi
  // không có [kích thước] viết tường minh thì lấy mảng từ typedef.
  // Mảng nhiều chiều: int m[2][3] — ghi arrayDims=[2,3] (chiều đầu có thể
  // để trống [] để suy ra từ khởi tạo); arraySize là TỔNG số phần tử.
  parseDeclaratorRest(type, nameTok, pointer, td = null) {
    // Chụp từ hạn định ngay đầu (trước khi parseInitializer có thể gọi
    // parseType khác trong ép kiểu/sizeof làm sai lệch _lastQualifiers).
    const isStatic = !!this._lastQualifiers?.static;
    const isConst = !!this._lastQualifiers?.const;
    if (this.enumConsts.has(nameTok.value)) {
      throw this.err(nameTok, `tên ${nameTok.value} trùng với hằng enum đã định nghĩa`);
    }
    if (this.typedefs.has(nameTok.value)) {
      throw this.err(nameTok, `tên ${nameTok.value} trùng với kiểu typedef đã định nghĩa`);
    }
    let arrayDims = null;
    let isArray = false;
    while (this.matchOp('[')) {
      if (!arrayDims) { arrayDims = []; isArray = true; }
      if (!this.matchOp(']')) {
        const sz = this.parseAssign();
        const v = evalConstExpr(sz, this.structs);
        if (v === null || v < 0 || !Number.isFinite(v)) {
          throw this.err(sz, 'kích thước mảng phải là hằng số');
        }
        arrayDims.push(v);
        this.expectOp(']', 'thiếu dấu ]');
      } else {
        // []: chiều này suy ra từ khởi tạo (chỉ chiều đầu được để trống).
        if (arrayDims.length > 0) {
          throw this.err(nameTok, 'chỉ chiều đầu của mảng được để trống []');
        }
        arrayDims.push(null);
      }
    }
    let arraySize = null;
    if (isArray) {
      arraySize = arrayDims.every((d) => d !== null && d !== undefined)
        ? arrayDims.reduce((a, b) => a * b, 1) : null;
    } else if (td?.isArray) {
      isArray = true;
      arraySize = td.arraySize;
      arrayDims = td.arrayDims || null;
    }
    let init = null;
    if (this.matchOp('=')) init = this.parseInitializer(isArray);
    const node = {
      kind: 'vardecl', type, name: nameTok.value,
      arraySize, init, isArray, line: nameTok.line,
    };
    if (arrayDims) node.arrayDims = arrayDims;
    if (pointer) node.pointer = pointer;
    // static: biến toàn cục thì không khác gì biến thường (1 file); biến
    // cục bộ thì codegen phải khởi tạo 1 lần lúc khởi động, không phải mỗi
    // lần chạy qua câu khai báo.
    if (isStatic) node.static = true;
    // const: codegen dùng để đưa mảng hằng toàn cục xuống ROM (bảng
    // RETLW) thay vì chiếm RAM — mảng const lớn (vd 70 weight int16)
    // không vừa 1 bank RAM nào (bank lớn nhất 96 byte) nhưng vừa ROM.
    if (isConst) node.const = true;
    return node;
  }

  // Một khai báo biến đầy đủ (đọc cả '*' và tên).
  parseDeclarator(type, td = null) {
    const pointer = this.parsePointerStars() + (td?.pointer || 0);
    const nameTok = this.expectIdent('cần tên biến');
    return this.parseDeclaratorRest(type, nameTok, pointer, td);
  }

  // Khởi tạo: {1,2,3} -> mảng Expr; còn lại -> 1 Expr (số, ký tự, chuỗi...).
  // Khởi tạo vô định kiểu {x} cho biến thường thì mở ra thành Expr đó.
  // Khởi tạo mảng nhiều chiều lồng nhau: {{1,2,3},{4,5,6}} -> mảng các
  // mảng Expr (codegen làm phẳng theo thứ tự hàng).
  parseInitializer(isArray) {
    if (this.matchOp('{')) {
      const items = [];
      if (!this.checkOp('}')) {
        while (true) {
          items.push(this.checkOp('{') ? this.parseInitializer(true) : this.parseAssign());
          if (this.matchOp(',')) {
            if (this.checkOp('}')) break;
            continue;
          }
          break;
        }
      }
      this.expectOp('}', 'thiếu dấu }');
      if (!isArray && items.length === 1) return items[0];
      return items;
    }
    return this.parseAssign();
  }

  // --- Khối và câu lệnh ---
  parseBlock() {
    const open = this.expectOp('{', 'thiếu dấu {');
    const stmts = [];
    while (!this.checkOp('}')) {
      if (this.peek().type === 'eof') throw this.err(this.peek(), 'thiếu dấu }');
      const s = this.parseStatement();
      if (Array.isArray(s)) stmts.push(...s);
      else if (s) stmts.push(s);
    }
    this.next(); // }
    return { kind: 'block', stmts, line: open.line };
  }

  // parseStatement có thể trả về 1 Stmt hoặc mảng Stmt (khai báo nhiều
  // biến cục bộ 1 dòng: `int a, b = 2;`).
  parseStatement() {
    const t = this.peek();
    if (t.type === 'op' && t.value === '{') return this.parseBlock();
    if (t.type === 'op' && t.value === ';') {
      this.next();
      return { kind: 'expr', expr: null, line: t.line };
    }
    // Nhãn: tên: — phải kiểm tra TRƯỚC nhánh khai báo biến (nhãn có thể
    // trùng tên với 1 typedef — trong C nhãn sống ở không gian tên riêng).
    if (t.type === 'ident' && this.peek(1).type === 'op' && this.peek(1).value === ':') {
      this.next(); // tên nhãn
      this.next(); // :
      return { kind: 'label', name: t.value, line: t.line };
    }
    // Khai báo biến cục bộ bắt đầu bằng tên kiểu <stdint.h> (ident, không
    // phải keyword): `uint8_t i = 0;` — parseType đã biết các tên này.
    // (Bắt buộc vì nhánh keyword bên dưới không bao giờ thấy ident.)
    if (t.type === 'ident' && this.isTypeStart(t)) {
      const type = this.parseType();
      const td = this._typedefInfo;
      const decls = [this.parseDeclarator(type, td)];
      while (this.matchOp(',')) decls.push(this.parseDeclarator(type, td));
      this.expectSemicolon();
      return decls;
    }
    if (t.type === 'keyword') {
      switch (t.value) {
        case 'if': return this.parseIf();
        case 'while': return this.parseWhile();
        case 'do': return this.parseDoWhile();
        case 'for': return this.parseFor();
        case 'switch': return this.parseSwitch();
        case 'break':
          this.next();
          this.expectSemicolon();
          return { kind: 'break', line: t.line };
        case 'continue':
          this.next();
          this.expectSemicolon();
          return { kind: 'continue', line: t.line };
        case 'return': {
          this.next();
          let expr = null;
          if (!this.checkOp(';')) expr = this.parseExpression();
          this.expectSemicolon();
          return { kind: 'return', expr, line: t.line };
        }
        case 'case':
        case 'default':
          throw this.err(t, 'case/default chỉ dùng trong switch');
        case 'else':
          throw this.err(t, 'else không có if tương ứng');
        case 'typedef':
          return this.parseTypedefStmt();
        case 'extern':
          throw this.err(t, 'extern chỉ dùng ở cấp file (khai báo toàn cục)');
        case 'goto': {
          this.next();
          const labelTok = this.expectIdent('cần tên nhãn (sau goto)');
          this.expectSemicolon();
          return { kind: 'goto', name: labelTok.value, line: t.line };
        }
        default:
          if (this.isTypeStart(t)) {
            const type = this.parseType();
            // Khai báo kiểu trần (struct Point {...};): chỉ định nghĩa kiểu,
            // không tạo biến nào — nuốt dấu ; rồi trả câu lệnh rỗng.
            if (this.checkOp(';')) {
              this.next();
              return { kind: 'expr', expr: null, line: t.line };
            }
            const td = this._typedefInfo;
            const decls = [this.parseDeclarator(type, td)];
            while (this.matchOp(',')) decls.push(this.parseDeclarator(type, td));
            this.expectSemicolon();
            return decls;
          }
          throw this.err(t, `không hiểu câu lệnh bắt đầu bằng "${t.value}"`);
      }
    }
    // Câu lệnh biểu thức
    const expr = this.parseExpression();
    this.expectSemicolon();
    return { kind: 'expr', expr, line: t.line };
  }

  // Biến 1 Stmt (hoặc mảng Stmt từ khai báo nhiều biến) thành 1 Stmt duy nhất.
  asStmt(s, line) {
    if (Array.isArray(s)) return { kind: 'block', stmts: s, line };
    return s;
  }

  parseIf() {
    const kw = this.expectKw('if');
    this.expectOp('(', 'thiếu dấu (');
    const cond = this.parseExpression();
    this.expectOp(')', 'thiếu dấu )');
    const then = this.asStmt(this.parseStatement(), kw.line);
    let els = null;
    if (this.matchKw('else')) els = this.asStmt(this.parseStatement(), kw.line);
    return { kind: 'if', cond, then, else: els, line: kw.line };
  }

  parseWhile() {
    const kw = this.expectKw('while');
    this.expectOp('(', 'thiếu dấu (');
    const cond = this.parseExpression();
    this.expectOp(')', 'thiếu dấu )');
    const body = this.asStmt(this.parseStatement(), kw.line);
    return { kind: 'while', cond, body, line: kw.line };
  }

  parseDoWhile() {
    const kw = this.expectKw('do');
    const body = this.asStmt(this.parseStatement(), kw.line);
    this.expectKw('while', 'thiếu while sau do');
    this.expectOp('(', 'thiếu dấu (');
    const cond = this.parseExpression();
    this.expectOp(')', 'thiếu dấu )');
    this.expectSemicolon();
    return { kind: 'dowhile', cond, body, line: kw.line };
  }

  parseFor() {
    const kw = this.expectKw('for');
    this.expectOp('(', 'thiếu dấu (');
    let init = null;
    if (!this.checkOp(';')) {
      if (this.isTypeStart(this.peek())) {
        const type = this.parseType();
        const td = this._typedefInfo;
        const decls = [this.parseDeclarator(type, td)];
        while (this.matchOp(',')) decls.push(this.parseDeclarator(type, td));
        init = decls.length === 1
          ? decls[0]
          : { kind: 'block', stmts: decls, line: kw.line };
      } else {
        const e = this.parseExpression();
        init = { kind: 'expr', expr: e, line: e.line };
      }
    }
    this.expectSemicolon();
    let cond = null;
    if (!this.checkOp(';')) cond = this.parseExpression();
    this.expectSemicolon();
    let incr = null;
    if (!this.checkOp(')')) incr = this.parseExpression();
    this.expectOp(')', 'thiếu dấu )');
    const body = this.asStmt(this.parseStatement(), kw.line);
    return { kind: 'for', init, cond, incr, body, line: kw.line };
  }

  parseSwitch() {
    const kw = this.expectKw('switch');
    this.expectOp('(', 'thiếu dấu (');
    const expr = this.parseExpression();
    this.expectOp(')', 'thiếu dấu )');
    this.expectOp('{', 'thiếu dấu {');
    const cases = [];
    let defaultStmts = null;
    let cur = null; // {value, stmts} của case/default đang đọc
    while (!this.checkOp('}')) {
      if (this.peek().type === 'eof') throw this.err(this.peek(), 'thiếu dấu }');
      if (this.checkKw('case')) {
        this.next();
        const vExpr = this.parseAssign();
        const v = evalConstExpr(vExpr, this.structs);
        if (v === null) throw this.err(vExpr, 'giá trị case phải là hằng số');
        this.expectOp(':', 'thiếu dấu :');
        cur = { value: v, stmts: [] };
        cases.push(cur);
        continue;
      }
      if (this.checkKw('default')) {
        const dt = this.next();
        this.expectOp(':', 'thiếu dấu :');
        if (defaultStmts !== null) throw this.err(dt, 'switch chỉ có 1 default');
        defaultStmts = [];
        cur = { value: null, stmts: defaultStmts };
        continue;
      }
      if (!cur) throw this.err(this.peek(), 'lệnh trong switch phải nằm trong case hoặc default');
      const s = this.parseStatement();
      if (Array.isArray(s)) cur.stmts.push(...s);
      else cur.stmts.push(s);
    }
    this.next(); // }
    return { kind: 'switch', expr, cases, defaultStmts, line: kw.line };
  }

  // --- Biểu thức ---
  parseExpression() {
    // Toán tử phẩy (độ ưu tiên thấp nhất): a, b -> tính a (bỏ kết quả),
    // trả b. Chỉ dùng ở nơi cần "biểu thức đầy đủ" (điều kiện, for,
    // return, trong ngoặc). Đối số hàm, khởi tạo, kích thước mảng và giá
    // trị enum dùng parseAssign nên dấu phẩy ở đó vẫn là dấu phân cách
    // (không bị nuốt thành toán tử phẩy).
    let expr = this.parseAssign();
    while (this.matchOp(',')) {
      const right = this.parseAssign();
      expr = { kind: 'comma', left: expr, right, line: expr.line };
    }
    return expr;
  }

  parseAssign() {
    const lhs = this.parseTernary();
    const t = this.peek();
    if (t.type === 'op' && ASSIGN_OPS.has(t.value)) {
      const op = this.next().value;
      if (!this.isValidTarget(lhs)) {
        throw this.err(t, 'vế trái phép gán không hợp lệ');
      }
      const value = this.parseAssign(); // gán kết hợp phải (a = b = 0)
      return { kind: 'assign', op, target: lhs, value, line: lhs.line };
    }
    return lhs;
  }

  isValidTarget(node) {
    if (!node) return false;
    if (node.kind === 'ident' || node.kind === 'member' || node.kind === 'index') return true;
    if (node.kind === 'unary' && node.op === '*') return true; // *p = ...
    return false;
  }

  parseTernary() {
    const cond = this.parseBinary(0);
    if (this.matchOp('?')) {
      const then = this.parseExpression();
      this.expectOp(':', 'thiếu dấu :');
      const els = this.parseTernary();
      return { kind: 'ternary', cond, then, else: els, line: cond.line };
    }
    return cond;
  }

  parseBinary(level) {
    if (level >= BINARY_LEVELS.length) return this.parseUnary();
    let left = this.parseBinary(level + 1);
    while (true) {
      const t = this.peek();
      if (t.type !== 'op' || !BINARY_LEVELS[level].includes(t.value)) break;
      const op = this.next().value;
      const right = this.parseBinary(level + 1);
      left = { kind: 'binary', op, left, right, line: left.line };
    }
    return left;
  }

  parseUnary() {
    const t = this.peek();
    // sizeof: toán tử một ngôi, trả kích thước theo byte (hằng số lúc
    // biên dịch). Dạng: sizeof(kiểu) | sizeof expr | sizeof(expr).
    // Nhận ra nhờ tên 'sizeof' (từ khoá C, lexer vẫn để dạng ident).
    // Toán hạng kiểu: token sau '(' là từ khoá kiểu; ngược lại là biểu thức.
    if (t.type === 'ident' && t.value === 'sizeof') {
      this.next(); // sizeof
      if (this.checkOp('(') && this.isTypeStart(this.peek(1))) {
        this.next(); // (
        const sizeofType = this.parseType();
        const td = this._typedefInfo;
        const pointer = this.parsePointerStars() + (td?.pointer || 0);
        this.expectOp(')', 'thiếu dấu )');
        const node = { kind: 'sizeof', sizeofType, pointer: pointer || 0, line: t.line };
        if (td?.isArray) node.arraySize = td.arraySize;
        return node;
      }
      const expr = this.parseUnary();
      return { kind: 'sizeof', expr, line: t.line };
    }
    if (t.type === 'op'
      && ['-', '!', '~', '++', '--', '*', '&', '+'].includes(t.value)) {
      this.next();
      const expr = this.parseUnary();
      return { kind: 'unary', op: t.value, expr, prefix: true, line: t.line };
    }
    // Ép kiểu: (kiểu)expr — nhận ra nhờ token sau '(' là từ khoá kiểu
    // (tên biến không thể là từ khoá nên không nhầm với (a+b)).
    if (t.type === 'op' && t.value === '(' && this.isTypeStart(this.peek(1))) {
      this.next(); // (
      const castType = this.parseType();
      const td = this._typedefInfo;
      const pointer = this.parsePointerStars() + (td?.pointer || 0);
      this.expectOp(')', 'thiếu dấu )');
      const expr = this.parseUnary();
      const node = { kind: 'unary', op: 'cast', castType, expr, prefix: true, line: t.line };
      if (pointer) node.pointer = pointer;
      return node;
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let expr = this.parsePrimary();
    while (true) {
      const t = this.peek();
      if (t.type === 'op' && t.value === '(') {
        if (expr.kind !== 'ident') throw this.err(t, 'chỉ gọi hàm theo tên');
        this.next();
        const args = [];
        if (!this.checkOp(')')) {
          while (true) {
            args.push(this.parseAssign());
            if (this.matchOp(',')) continue;
            break;
          }
        }
        this.expectOp(')', 'thiếu dấu )');
        expr = { kind: 'call', name: expr.name, args, line: expr.line };
        continue;
      }
      if (t.type === 'op' && t.value === '[') {
        this.next();
        const index = this.parseExpression();
        this.expectOp(']', 'thiếu dấu ]');
        expr = { kind: 'index', base: expr, index, line: expr.line };
        continue;
      }
      if (t.type === 'op' && (t.value === '.' || t.value === '->')) {
        const isArrow = t.value === '->';
        this.next();
        const fieldTok = this.peek();
        if (fieldTok.type !== 'ident') {
          throw this.err(fieldTok, 'thiếu tên trường (sau dấu .)');
        }
        this.next();
        // Truy cập thành viên struct/union: base là biểu thức bất kỳ
        // (p.x, arr[i].x, p->y, (*p).x, p.inner.x). Base là ident thì giữ
        // thêm baseName để đường bit SFR (PORTBbits.RB0) nhận ra nhanh.
        const node = { kind: 'member', base: expr, field: fieldTok.value, line: expr.line };
        if (expr.kind === 'ident') node.baseName = expr.name;
        if (isArrow) node.arrow = true;
        expr = node;
        continue;
      }
      if (t.type === 'op' && (t.value === '++' || t.value === '--')) {
        this.next();
        expr = { kind: 'unary', op: t.value, expr, prefix: false, line: t.line };
        continue;
      }
      break;
    }
    return expr;
  }

  parsePrimary() {
    const t = this.peek();
    if (t.type === 'num') {
      this.next();
      if (t.isFloat) throw this.err(t, 'số thực chưa hỗ trợ');
      return { kind: 'num', value: t.value, type: numLiteralType(t), line: t.line };
    }
    if (t.type === 'char') {
      this.next();
      return { kind: 'num', value: t.value, type: 'char', line: t.line };
    }
    if (t.type === 'str') {
      this.next();
      return { kind: 'str', value: t.value, line: t.line };
    }
    if (t.type === 'ident') {
      this.next();
      // Hằng chuẩn của C (true/false/NULL): nhận sẵn như hằng số, không
      // phải tên biến — nếu không, kiểm tra ngữ nghĩa sẽ báo "biến chưa
      // khai báo".
      if (STD_CONSTANTS.has(t.value)) {
        return { kind: 'num', value: STD_CONSTANTS.get(t.value), type: 'int', line: t.line };
      }
      // Hằng enum do người dùng định nghĩa: cũng thành literal số ngay lúc
      // parse (nên dùng được trong case, kích thước mảng, biểu thức hằng).
      if (this.enumConsts.has(t.value)) {
        return { kind: 'num', value: this.enumConsts.get(t.value), type: 'int', line: t.line };
      }
      return { kind: 'ident', name: t.value, line: t.line };
    }
    if (t.type === 'op' && t.value === '(') {
      this.next();
      const e = this.parseExpression();
      this.expectOp(')', 'thiếu dấu )');
      return e;
    }
    throw this.err(t, 'cần biểu thức');
  }
}

// ===========================================================================
// KIỂM TRA NGỮ NGHĨA TỐI THIỂU — đi bộ trên AST sau khi parse xong
// ===========================================================================
// - hàm main phải tồn tại
// - biến dùng trước khi khai báo trong cùng phạm vi -> lỗi
//   (phạm vi: toàn cục + từng khối; biến toàn cục chỉ thấy được trong hàm
//   nào định nghĩa SAU dòng khai báo của nó; tên SFR/bit PIC coi như đã
//   khai báo sẵn nhờ #include <xc.h>; mọi tên kết thúc bằng "bits" cũng
//   được coi là struct bit XC8 có sẵn)
// - gọi hàm chưa định nghĩa -> lỗi (trừ __delay_ms/__delay_us; hàm định
//   nghĩa sau vẫn được gọi vì đã gom tên hàm trước)
// - return có giá trị trong hàm void -> lỗi
// - break/continue ngoài vòng lặp/switch -> lỗi
// - khai báo trùng tên trong cùng phạm vi -> lỗi
// KHÔNG kiểm tra kiểu chặt (gán int vào char cứ cho qua, codegen tự cắt).
// Đệ quy (hàm tự gọi mình) KHÔNG báo ở đây — codegen báo sau.

function checkSemantics(ast) {
  const errors = [];
  const funcs = new Map(); // tên -> FuncDef
  const globals = []; // VarDecl toàn cục, theo thứ tự xuất hiện
  for (const d of ast.decls) {
    if (d.kind === 'func') {
      const prev = funcs.get(d.name);
      if (prev && prev.body && d.body) {
        errors.push({ line: d.line, message: `hàm ${d.name} đã định nghĩa` });
      } else if (!prev) {
        funcs.set(d.name, d);
      } else if (!prev.body && d.body) {
        // Định nghĩa thật thay thế khai báo mẫu (để cờ isr và thân hàm
        // của định nghĩa được dùng khi kiểm tra lệnh gọi).
        funcs.set(d.name, d);
      }
    } else if (d.kind === 'vardecl') {
      globals.push(d);
    }
  }
  if (!funcs.has('main')) {
    errors.push({ line: 1, message: 'hàm main không có' });
  }

  // --- Kiểm tra hàm ngắt: PIC16 chỉ có 1 vector nên chỉ được 1 ISR;
  // ISR phải trả void và không có tham số (luật XC8).
  const isrDefs = ast.decls.filter((d) => d.kind === 'func' && d.body && d.isr);
  // Tên các hàm ngắt (kể cả prototype) — checkExpr dùng để chặn gọi
  // trực tiếp hàm ngắt; gắn lên Map funcs để khỏi đổi chữ ký checkExpr.
  funcs.isrNames = new Set(ast.decls.filter((d) => d.kind === 'func' && d.isr).map((d) => d.name));
  if (isrDefs.length > 1) {
    errors.push({ line: isrDefs[1].line, message: `chỉ được có 1 hàm ngắt (__interrupt) — đã có ${isrDefs[0].name} (dòng ${isrDefs[0].line}) và ${isrDefs[1].name}` });
  }
  for (const fn of isrDefs) {
    if (fn.returnType !== 'void' || fn.pointer) {
      errors.push({ line: fn.line, message: `hàm ngắt ${fn.name} phải trả về void` });
    }
    if (fn.params.length > 0) {
      errors.push({ line: fn.line, message: `hàm ngắt ${fn.name} không được có tham số` });
    }
  }

  // Phạm vi toàn cục "gốc": chỉ chứa tên SFR/bit (dòng 0 = luôn thấy được).
  const seedScope = () => {
    const m = new Map();
    for (const name of SFR_NAMES) m.set(name, 0);
    return m;
  };

  // --- Kiểm tra biến toàn cục (khởi tạo chỉ được dùng biến khai báo trước) ---
  {
    const scope = seedScope();
    // Tên -> có phải extern không (để extern + định nghĩa cùng tên hợp lệ).
    const userGlobals = new Map();
    for (const g of globals) {
      if (g.init) checkExpr(g.init, [scope], errors, funcs);
      if (userGlobals.has(g.name)) {
        // extern + định nghĩa (hoặc extern + extern) cùng tên là hợp lệ
        // trong C; chỉ 2 định nghĩa thật mới là trùng tên.
        if (!(userGlobals.get(g.name) || g.extern)) {
          errors.push({ line: g.line, message: `biến ${g.name} đã khai báo` });
        }
        if (!g.extern) userGlobals.set(g.name, false);
      } else {
        userGlobals.set(g.name, !!g.extern);
        scope.set(g.name, g.line);
      }
    }
  }

  // --- Kiểm tra từng hàm ---
  for (const fn of funcs.values()) {
    if (!fn.body) continue; // prototype: không có thân để kiểm tra
    const ctx = { ret: fn.returnType, loop: 0, sw: 0 };
    // Nhãn sống ở phạm vi hàm (goto nhảy tới nhãn ở bất cứ khối nào trong
    // cùng hàm, kể cả nhãn định nghĩa SAU goto) nên gom hết trước.
    ctx.labels = new Set();
    collectLabels(fn.body, ctx.labels);
    const globalScope = seedScope();
    for (const g of globals) {
      if (g.line < fn.line) globalScope.set(g.name, g.line);
    }
    const scopes = [globalScope];
    const paramScope = new Map();
    for (const p of fn.params) {
      if (p.name) paramScope.set(p.name, fn.line);
    }
    scopes.push(paramScope);
    checkBlock(fn.body, scopes, ctx, errors, funcs);
  }
  return errors;
}

// Gom tên các nhãn trong 1 cây câu lệnh (nhãn sống ở phạm vi hàm).
function collectLabels(stmt, out) {
  if (!stmt) return;
  if (Array.isArray(stmt)) { for (const s of stmt) collectLabels(s, out); return; }
  switch (stmt.kind) {
    case 'label': out.add(stmt.name); break;
    case 'block': for (const s of stmt.stmts) collectLabels(s, out); break;
    case 'if': collectLabels(stmt.then, out); if (stmt.else) collectLabels(stmt.else, out); break;
    case 'while': case 'dowhile': collectLabels(stmt.body, out); break;
    case 'for': collectLabels(stmt.body, out); break;
    case 'switch':
      for (const c of stmt.cases) for (const s of c.stmts) collectLabels(s, out);
      if (stmt.defaultStmts) for (const s of stmt.defaultStmts) collectLabels(s, out);
      break;
    default: break;
  }
}

// Tìm tên biến trong ngăn xếp phạm vi (tìm từ khối trong cùng ra ngoài).
// Trả về dòng khai báo, hoặc undefined nếu chưa khai báo.
function lookupVar(scopes, name) {
  for (let i = scopes.length - 1; i >= 0; i--) {
    if (scopes[i].has(name)) return scopes[i].get(name);
  }
  return undefined;
}

function declareVar(scopes, decl, errors) {
  const cur = scopes[scopes.length - 1];
  if (cur.has(decl.name)) {
    errors.push({ line: decl.line, message: `biến ${decl.name} đã khai báo` });
    return;
  }
  cur.set(decl.name, decl.line);
}

// Kiểm tra phần khởi tạo của 1 VarDecl rồi mới ghi tên vào phạm vi hiện tại
// (để `int a = a;` bị báo "chưa khai báo biến a" — đúng như C).
function checkVarDecl(decl, scopes, errors, funcs) {
  if (decl.init) checkExpr(decl.init, scopes, errors, funcs);
  declareVar(scopes, decl, errors);
}

function checkBlock(block, scopes, ctx, errors, funcs) {
  scopes.push(new Map());
  for (const s of block.stmts) checkStmt(s, scopes, ctx, errors, funcs);
  scopes.pop();
}

function checkStmt(stmt, scopes, ctx, errors, funcs) {
  switch (stmt.kind) {
    case 'block':
      checkBlock(stmt, scopes, ctx, errors, funcs);
      break;
    case 'vardecl':
      checkVarDecl(stmt, scopes, errors, funcs);
      break;
    case 'expr':
      if (stmt.expr) checkExpr(stmt.expr, scopes, errors, funcs);
      break;
    case 'if':
      checkExpr(stmt.cond, scopes, errors, funcs);
      checkStmt(stmt.then, scopes, ctx, errors, funcs);
      if (stmt.else) checkStmt(stmt.else, scopes, ctx, errors, funcs);
      break;
    case 'while':
    case 'dowhile':
      checkExpr(stmt.cond, scopes, errors, funcs);
      ctx.loop++;
      checkStmt(stmt.body, scopes, ctx, errors, funcs);
      ctx.loop--;
      break;
    case 'for': {
      scopes.push(new Map()); // biến khởi tạo chỉ sống trong vòng for
      if (stmt.init) {
        if (stmt.init.kind === 'vardecl') checkVarDecl(stmt.init, scopes, errors, funcs);
        else if (stmt.init.kind === 'block') {
          for (const d of stmt.init.stmts) checkVarDecl(d, scopes, errors, funcs);
        } else if (stmt.init.kind === 'expr' && stmt.init.expr) {
          checkExpr(stmt.init.expr, scopes, errors, funcs);
        }
      }
      if (stmt.cond) checkExpr(stmt.cond, scopes, errors, funcs);
      if (stmt.incr) checkExpr(stmt.incr, scopes, errors, funcs);
      ctx.loop++;
      checkStmt(stmt.body, scopes, ctx, errors, funcs);
      ctx.loop--;
      scopes.pop();
      break;
    }
    case 'switch': {
      checkExpr(stmt.expr, scopes, errors, funcs);
      ctx.sw++;
      scopes.push(new Map());
      for (const c of stmt.cases) {
        for (const s of c.stmts) checkStmt(s, scopes, ctx, errors, funcs);
      }
      if (stmt.defaultStmts) {
        for (const s of stmt.defaultStmts) checkStmt(s, scopes, ctx, errors, funcs);
      }
      scopes.pop();
      ctx.sw--;
      break;
    }
    case 'break':
      if (ctx.loop === 0 && ctx.sw === 0) {
        errors.push({ line: stmt.line, message: 'break ở ngoài vòng lặp hoặc switch' });
      }
      break;
    case 'continue':
      if (ctx.loop === 0) {
        errors.push({ line: stmt.line, message: 'continue ở ngoài vòng lặp' });
      }
      break;
    case 'return':
      if (ctx.ret === 'void' && stmt.expr) {
        errors.push({ line: stmt.line, message: 'hàm void không được trả về giá trị' });
      }
      if (stmt.expr) checkExpr(stmt.expr, scopes, errors, funcs);
      break;
    case 'label':
      // Nhãn đã gom trước vào ctx.labels; không cần kiểm tra gì thêm.
      break;
    case 'goto':
      if (!ctx.labels || !ctx.labels.has(stmt.name)) {
        errors.push({ line: stmt.line, message: `nhãn ${stmt.name} không tồn tại trong hàm` });
      }
      break;
    default:
      break;
  }
}

function checkExpr(expr, scopes, errors, funcs) {
  if (!expr) return;
  if (Array.isArray(expr)) {
    for (const e of expr) checkExpr(e, scopes, errors, funcs);
    return;
  }
  switch (expr.kind) {
    case 'num':
    case 'str':
      break;
    case 'ident':
      if (lookupVar(scopes, expr.name) === undefined) {
        errors.push({ line: expr.line, message: `chưa khai báo biến ${expr.name}` });
      }
      break;
    case 'member':
      // PORTBbits.RB0: base là tên bit SFR có sẵn (không phải biến khai
      // báo) -> không cần kiểm tra. Còn lại kiểm tra đệ quy biểu thức base
      // (biến struct phải đã khai báo, arr[i].x phải có arr, ...).
      if (expr.baseName && expr.baseName.endsWith('bits')
        && lookupVar(scopes, expr.baseName) === undefined) break;
      if (expr.base) checkExpr(expr.base, scopes, errors, funcs);
      break;
    case 'call':
      if (funcs.isrNames && funcs.isrNames.has(expr.name)) {
        errors.push({ line: expr.line, message: `không được gọi trực tiếp hàm ngắt ${expr.name} — nó chỉ chạy khi ngắt xảy ra` });
      }
      if (!funcs.has(expr.name) && !BUILTIN_FUNCS.has(expr.name)) {
        errors.push({ line: expr.line, message: `chưa khai báo hàm ${expr.name}` });
      }
      for (const a of expr.args) checkExpr(a, scopes, errors, funcs);
      break;
    case 'sizeof':
      // Toán hạng sizeof không được tính giá trị lúc chạy, nhưng tên biến
      // trong đó vẫn phải đã khai báo (đúng ngữ nghĩa C).
      if (expr.expr) checkExpr(expr.expr, scopes, errors, funcs);
      break;
    case 'index':
      checkExpr(expr.base, scopes, errors, funcs);
      checkExpr(expr.index, scopes, errors, funcs);
      break;
    case 'binary':
      checkExpr(expr.left, scopes, errors, funcs);
      checkExpr(expr.right, scopes, errors, funcs);
      break;
    case 'unary':
      checkExpr(expr.expr, scopes, errors, funcs);
      break;
    case 'assign':
      checkExpr(expr.target, scopes, errors, funcs);
      checkExpr(expr.value, scopes, errors, funcs);
      break;
    case 'ternary':
      checkExpr(expr.cond, scopes, errors, funcs);
      checkExpr(expr.then, scopes, errors, funcs);
      checkExpr(expr.else, scopes, errors, funcs);
      break;
    case 'comma':
      checkExpr(expr.left, scopes, errors, funcs);
      checkExpr(expr.right, scopes, errors, funcs);
      break;
    default:
      break;
  }
}

// ===========================================================================
// ĐIỂM VÀO CHÍNH
// ===========================================================================

// parseC(source) -> {ast, errors, xtalFreq}
//   ast: cây Program (xem dạng AST ở đầu file), hoặc null khi có lỗi.
//   errors: [{line, message}] — line là dòng C gốc, message tiếng Việt.
//   xtalFreq: số lấy từ #define _XTAL_FREQ, mặc định 4000000.
export function parseC(source) {
  const pre = preprocessC(source);
  if (pre.errors.length > 0) {
    return { ast: null, errors: pre.errors, xtalFreq: pre.xtalFreq };
  }
  const lex = tokenizeC(pre.code);
  if (lex.errors.length > 0) {
    return { ast: null, errors: lex.errors, xtalFreq: pre.xtalFreq };
  }
  let ast;
  let parser;
  try {
    parser = new Parser(lex.tokens);
    ast = parser.parseProgram();
  } catch (e) {
    if (e instanceof CError) {
      return { ast: null, errors: [{ line: e.line, message: e.message }], xtalFreq: pre.xtalFreq };
    }
    throw e;
  }
  ast.defines = pre.defines; // để codegen tra cứu #define (vd _XTAL_FREQ)
  ast.structs = parser.structs; // bảng struct/union (tag -> {members, size})
  const semErrors = checkSemantics(ast);
  if (semErrors.length > 0) {
    return { ast: null, errors: semErrors, xtalFreq: pre.xtalFreq };
  }
  return { ast, errors: [], xtalFreq: pre.xtalFreq };
}
