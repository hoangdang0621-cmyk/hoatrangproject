#include <xc.h>
#include <stdint.h>

// Cau hinh PIC16F877A
#pragma config FOSC = XT
#pragma config WDTE = OFF
#pragma config PWRTE = ON
#pragma config BOREN = ON
#pragma config LVP = OFF
#pragma config CPD = OFF
#pragma config WRT = OFF
#pragma config CP = OFF

#define _XTAL_FREQ 4000000

// Khai bao chan LCD
#define LCD_RS   RE0
#define LCD_EN   RE1
#define LCD_DATA PORTD

// Phat xung cho phep LCD
void LCD_Enable(void)
{
    LCD_EN = 1;
    __delay_us(5);
    LCD_EN = 0;
    __delay_us(50);
}

// Gui lenh den LCD
void LCD_Command(unsigned char cmd)
{
    LCD_RS = 0;
    LCD_DATA = cmd;
    LCD_Enable();
    __delay_ms(2);
}

// Gui ky tu den LCD
void LCD_Char(unsigned char data)
{
    LCD_RS = 1;
    LCD_DATA = data;
    LCD_Enable();
}

// Khoi tao LCD che do 8 bit
void LCD_Init(void)
{
    ADCON1 = 0x06;

    TRISD = 0x00;
    TRISE = 0x00;

    PORTD = 0x00;
    PORTE = 0x00;

    __delay_ms(30);

    LCD_Command(0x38);
    LCD_Command(0x38);
    LCD_Command(0x38);
    LCD_Command(0x0C);
    LCD_Command(0x06);
    LCD_Command(0x01);

    __delay_ms(5);
}

// Di chuyen con tro LCD
void LCD_SetCursor(unsigned char row,
                   unsigned char col)
{
    if (row == 1)
        LCD_Command(0x80 + col - 1);
    else
        LCD_Command(0xC0 + col - 1);
}

// Hien thi chuoi ky tu
void LCD_String(const char *str)
{
    while (*str)
    {
        LCD_Char(*str++);
    }
}

// Chuong trinh chinh
void main(void)
{
    unsigned char i;
    unsigned char j;

    // Them khoang trang de tao hieu ung chay chu
    const char message[] =
        "                Happy New Year - 2027"
        "                ";

    // Cau hinh nut nhan
    TRISB = 0xFF;
    OPTION_REGbits.nRBPU = 0;

    // Dong co tam thoi khong hoat dong
    CCP1CON = 0x00;
    PORTCbits.RC2 = 0;
    TRISCbits.TRISC2 = 0;

    // Khoi tao LCD
    LCD_Init();

    // Hien thi dong thu hai
    LCD_SetCursor(2, 1);
    LCD_String("   WELCOME!!!   ");

    while (1)
    {
        for (i = 0; i <= sizeof(message) - 17; i++)
        {
            LCD_SetCursor(1, 1);

            for (j = 0; j < 16; j++)
            {
                LCD_Char(message[i + j]);
            }

            __delay_ms(250);
        }
    }
}
