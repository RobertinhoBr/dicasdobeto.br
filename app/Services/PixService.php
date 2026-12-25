<?php

namespace App\Services;

class PixService
{
    public static function sanitizeText(string $text, int $maxLen = 25): string
    {
        $map = [
            'á'=>'a','à'=>'a','ã'=>'a','â'=>'a','ä'=>'a','Á'=>'A','À'=>'A','Ã'=>'A','Â'=>'A','Ä'=>'A',
            'é'=>'e','è'=>'e','ê'=>'e','ë'=>'e','É'=>'E','È'=>'E','Ê'=>'E','Ë'=>'E',
            'í'=>'i','ì'=>'i','î'=>'i','ï'=>'i','Í'=>'I','Ì'=>'I','Î'=>'I','Ï'=>'I',
            'ó'=>'o','ò'=>'o','õ'=>'o','ô'=>'o','ö'=>'o','Ó'=>'O','Ò'=>'O','Õ'=>'O','Ô'=>'O','Ö'=>'O',
            'ú'=>'u','ù'=>'u','û'=>'u','ü'=>'u','Ú'=>'U','Ù'=>'U','Û'=>'U','Ü'=>'U',
            'ç'=>'c','Ç'=>'C','ñ'=>'n','Ñ'=>'N'
        ];
        $clean = strtr($text, $map);
        $clean = preg_replace('/[^a-zA-Z0-9 .\-]/', '', $clean) ?? '';
        return strtoupper(substr(trim($clean), 0, $maxLen));
    }

    public static function emvField(string $id, string $value): string
    {
        $len = str_pad((string) strlen($value), 2, '0', STR_PAD_LEFT);
        return $id . $len . $value;
    }

    public static function crc16CCITT(string $payload): string
    {
        $crc = 0xFFFF;
        $len = strlen($payload);
        for ($i = 0; $i < $len; $i++) {
            $crc ^= (ord($payload[$i]) << 8);
            for ($j = 0; $j < 8; $j++) {
                if (($crc & 0x8000) !== 0) {
                    $crc = (($crc << 1) ^ 0x1021) & 0xFFFF;
                } else {
                    $crc = ($crc << 1) & 0xFFFF;
                }
            }
        }
        return strtoupper(str_pad(dechex($crc), 4, '0', STR_PAD_LEFT));
    }

    public static function generateBrCode(
        string $chavePix,
        string $nomeRecebedor,
        string $cidade,
        float $valor,
        string $txid,
        string $descricao = 'Bolao Robertinho 2027'
    ): string {
        $cleanKey = trim($chavePix);
        $cleanName = self::sanitizeText($nomeRecebedor ?: 'JOAO ROBERTO CARDOSO', 25);
        $cleanCity = self::sanitizeText($cidade ?: 'RIO DE JANEIRO', 15);
        $cleanTxid = substr(preg_replace('/[^a-zA-Z0-9]/', '', $txid) ?? 'BOLAO2027', 0, 25) ?: 'BOLAO2027';
        $cleanDesc = self::sanitizeText($descricao, 35);

        $gui = self::emvField('00', 'br.gov.bcb.pix');
        $key = self::emvField('01', $cleanKey);
        $info = $cleanDesc !== '' ? self::emvField('02', $cleanDesc) : '';
        $merchantAccountInfo = self::emvField('26', $gui . $key . $info);

        $partial =
            self::emvField('00', '01') .
            $merchantAccountInfo .
            self::emvField('52', '0000') .
            self::emvField('53', '986') .
            self::emvField('54', number_format($valor, 2, '.', '')) .
            self::emvField('58', 'BR') .
            self::emvField('59', $cleanName) .
            self::emvField('60', $cleanCity) .
            self::emvField('62', self::emvField('05', $cleanTxid)) .
            '6304';

        return $partial . self::crc16CCITT($partial);
    }

    public static function generateTxid(int $grupoNum, int $cotaNum): string
    {
        $rand = strtoupper(substr(bin2hex(random_bytes(4)), 0, 6));
        $g = str_pad((string) $grupoNum, 2, '0', STR_PAD_LEFT);
        $c = str_pad((string) $cotaNum, 3, '0', STR_PAD_LEFT);
        $ts = strtoupper(substr(base_convert((string) time(), 10, 36), -5));
        return substr("B27G{$g}C{$c}{$ts}{$rand}", 0, 25);
    }
}
