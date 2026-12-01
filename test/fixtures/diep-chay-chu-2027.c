#include <xc.h>
#include <stdint.h>

//==================================================
// CAU HINH PIC16F877A
//==================================================
#pragma config FOSC = XT
#pragma config WDTE = OFF
#pragma config PWRTE = ON
#pragma config BOREN = ON
#pragma config LVP = OFF
#pragma config CPD = OFF
#pragma config WRT = OFF
#pragma config CP = OFF

#define _XTAL_FREQ 4000000UL

//==================================================
// KHAI BAO CHAN KET NOI
//==================================================
#define LCD_RS     PORTEbits.RE0
#define LCD_EN     PORTEbits.RE1
#define LCD_DATA   PORTD

#define BUTTON1    PORTCbits.RC1
#define BUTTON2    PORTCbits.RC2

#define LED        PORTBbits.RB1

//==================================================
// KHAI BAO BIEN
//==================================================

// Them khoang trang de chu chay tu ngoai man hinh
const char Chuoi[] =
    "                "
    "Happy new year 2027"
    "                ";

#define LCD_WIDTH   16
#define MIN_DELAY   50
#define MAX_DELAY   1000
#define STEP_DELAY  50

uint16_t Toc_do = 300;
uint8_t Vi_tri = 0;

// Trang thai truoc cua nut nhan
uint8_t BTN1_Cu = 1;
uint8_t BTN2_Cu = 1;

//==================================================
// HAM TAO XUNG CHO LCD
//==================================================
void LCD_Enable(void)
{
    LCD_EN = 1;
    __delay_us(5);
    LCD_EN = 0;
    __delay_us(50);
}

//==================================================
// GUI LENH DEN LCD
//==================================================
void LCD_Command(uint8_t Lenh)
{
    LCD_RS = 0;
    LCD_DATA = Lenh;
    LCD_Enable();

    if (Lenh == 0x01 || Lenh == 0x02)
    {
        __delay_ms(2);
    }
}

//==================================================
// GUI KY TU DEN LCD
//==================================================
void LCD_Char(char Ky_tu)
{
    LCD_RS = 1;
    LCD_DATA = Ky_tu;
    LCD_Enable();
}

//==================================================
// GUI CHUOI KY TU DEN LCD
//==================================================
void LCD_String(const char *s)
{
    while (*s != '\0')
    {
        LCD_Char(*s);
        s++;
    }
}

//==================================================
// DAT VI TRI CON TRO LCD
//==================================================
void LCD_SetCursor(uint8_t Hang, uint8_t Cot)
{
    if (Hang == 1)
        LCD_Command(0x80 + Cot);
    else
        LCD_Command(0xC0 + Cot);
}

//==================================================
// KHOI TAO LCD CHE DO 8 BIT
//==================================================
void LCD_Init(void)
{
    LCD_RS = 0;
    LCD_EN = 0;

    __delay_ms(30);

    LCD_Command(0x30);
    __delay_ms(5);

    LCD_Command(0x30);
    __delay_us(150);

    LCD_Command(0x30);

    LCD_Command(0x38);  // 8 bit, 2 dong
    LCD_Command(0x0C);  // Bat LCD, tat con tro
    LCD_Command(0x06);  // Tu tang dia chi
    LCD_Command(0x01);  // Xoa man hinh
}

//==================================================
// KIEM TRA HAI NUT NHAN
//==================================================
void Kiem_tra_nut_nhan(void)
{
    // BUTTON 1: Tang toc do
    if (BUTTON1 == 0 && BTN1_Cu == 1)
    {
        __delay_ms(20);

        if (BUTTON1 == 0)
        {
            if (Toc_do > MIN_DELAY)
            {
                Toc_do = Toc_do - STEP_DELAY;
            }
        }
    }

    // BUTTON 2: Giam toc do
    if (BUTTON2 == 0 && BTN2_Cu == 1)
    {
        __delay_ms(20);

        if (BUTTON2 == 0)
        {
            if (Toc_do < MAX_DELAY)
            {
                Toc_do = Toc_do + STEP_DELAY;
            }
        }
    }

    BTN1_Cu = BUTTON1;
    BTN2_Cu = BUTTON2;
}

//==================================================
// HIEN THI THOI GIAN DICH CHUYEN TREN DONG 2
//==================================================
void Hien_thi_toc_do(void)
{
    LCD_SetCursor(2, 0);

    LCD_String("Delay: ");

    LCD_Char(Toc_do / 1000 + '0');
    LCD_Char((Toc_do / 100) % 10 + '0');
    LCD_Char((Toc_do / 10) % 10 + '0');
    LCD_Char(Toc_do % 10 + '0');

    LCD_String(" ms  ");
}

//==================================================
// HIEN THI 16 KY TU TREN DONG 1
//==================================================
void Chay_chu(void)
{
    uint8_t i;

    LCD_SetCursor(1, 0);

    for (i = 0; i < LCD_WIDTH; i++)
    {
        LCD_Char(Chuoi[Vi_tri + i]);
    }

    Vi_tri++;

    // Quay lai dau chuoi khi chay het
    if (Vi_tri > sizeof(Chuoi) - 1 - LCD_WIDTH)
    {
        Vi_tri = 0;
    }
}

//==================================================
// CHUONG TRINH CHINH
//==================================================
void main(void)
{
    uint16_t Thoi_gian = 0;

    // Cau hinh tat ca chan AN thanh Digital
    ADCON1 = 0x06;

    // Khoi tao gia tri cac cong
    PORTD = 0x00;
    PORTE = 0x00;
    PORTB = 0x00;

    // PORTD va PORTE dieu khien LCD
    TRISD = 0x00;
    TRISE = 0x00;

    // RC1, RC2 la ngo vao
    TRISCbits.TRISC1 = 1;
    TRISCbits.TRISC2 = 1;

    // RB1 dieu khien LED
    TRISBbits.TRISB1 = 0;

    LED = 0;

    LCD_Init();

    Chay_chu();
    Hien_thi_toc_do();

    while (1)
    {
        // Kiem tra nut nhan lien tuc
        Kiem_tra_nut_nhan();

        // Doi 10 ms
        __delay_ms(10);
        Thoi_gian += 10;

        // Den thoi diem dich chuyen chu
        if (Thoi_gian >= Toc_do)
        {
            Thoi_gian = 0;

            Chay_chu();
            Hien_thi_toc_do();

            // Dao trang thai LED
            LED = !LED;
        }
    }
}
