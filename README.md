# Bolão Mega Sena dos amigos do Robertinho 2027

Aplicativo web mobile-first (PWA) inspirado no layout do **Tá Kombinado**, criado para organizar o bolão da Mega-Sena 2027 entre amigos com transparência, validação automática de Pix, limite de **100 usuários por grupo** (com abertura automática de novos grupos) e explicação detalhada sobre regras, divisão de valores e tributação em CPF único.

## Funcionalidades

- **Grupos com limite de 100 participantes**: Ao atingir 100 cotas/usuários em um grupo (`Grupo 01`), o sistema fecha o grupo como `LOTADO` e cria automaticamente o `Grupo 02` (`ABERTO`).
- **Pix Automático (EMVCo BR Code + QR Code + Webhook)**:
  - Gera QR Code e código **Pix Copia e Cola** com `txid` exclusivo para cada participante.
  - Endpoint `POST /api/pix/webhook` pronto para confirmação automática via provedor Pix (Efí, Mercado Pago, OpenPix, Asaas) + polling em tempo real na tela do usuário (`GET /api/pix/status/:txid`).
  - Modo `sandbox` para testes locais com botão de simulação.
- **Transparência & Tributação (CPF Único vs. Bolão Caixa)**:
  - Seção dedicada explicando IR na fonte (30%), diferença entre Bolão Oficial da Caixa (DAPLOTO individual) e aposta em CPF único, risco de ITCMD estadual (até 8% se interpretado como doação) e geração de **Dossiê Comprobatório (CSV)** prévio ao sorteio.
  - **Simulador interativo** de divisão do prêmio por cota.
- **Grupo do WhatsApp integrado**: Link direto para `https://chat.whatsapp.com/CWW35vzECWV1gePTN0LTNm`.
- **Painel Admin (`/admin` / aba Admin)**: Upload da foto do bilhete oficial da Caixa, registro das dezenas apostadas e exportação do Dossiê Fiscal.

## Banco de Dados MySQL

Importe `database/schema.sql` no seu MySQL (`u879188518_bolao27`) ou configure o `.env` para que a aplicação crie as tabelas automaticamente na inicialização.

## Como executar localmente

```bash
npm install
npm test
npm start
```

Acesse `http://localhost:3000`.
