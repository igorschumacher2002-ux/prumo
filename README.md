# Prumo: controle financeiro pessoal

Receitas, despesas, contas, cartões, dívidas, orçamento, metas, relatórios e análises, com login e dados separados por usuário.

## Rodar no computador

Precisa do [Node.js](https://nodejs.org) 22.18 ou mais novo.

**Windows:** extraia a pasta e dê dois cliques em `iniciar.bat`. Ele prepara tudo na primeira vez, abre o navegador e precisa ficar com a janela aberta enquanto você usa o app.

Se o **Controle de Aplicativo Inteligente** bloquear o `iniciar.bat`, não precisa desligar a proteção. Na pasta extraída, clique na barra de endereço do Explorador, digite `cmd`, tecle Enter e rode `npm ci --omit=dev` (só na primeira vez) e `npm start`.

Pelo terminal, dentro da pasta do projeto:

```bash
npm install
npm run build
npm start
```

Deixe o terminal aberto: se ele fechar, o navegador mostra "conexão recusada". Abra http://localhost:3000 e crie sua conta. Os dados ficam em `data/prumo.db`.

Com Docker: `docker compose up -d --build`.

Para desenvolver, `npm run dev` recarrega a interface em http://localhost:5173.

## Usar pelo celular

O app precisa estar em um servidor com HTTPS e **disco persistente** (o banco é um arquivo). Servem um VPS com Docker ou serviços que aceitam Dockerfile com volume montado em `/data`. Depois, no navegador do celular, use "Adicionar à tela de início".

| Variável | Para quê | Padrão |
|---|---|---|
| `PORT` | Porta | `3000` |
| `HOST` | Endereço em que o servidor escuta | todos |
| `DATABASE_PATH` | Arquivo do banco | `data/prumo.db` |
| `APP_TZ` | Fuso que define "hoje" | `America/Sao_Paulo` |
| `ALLOW_SIGNUP` | `0` bloqueia novos cadastros | aberto |
| `TRUST_PROXY` | `1` se houver proxy próprio na frente | desligado |
| `COOKIE_SECURE` | `1` força cookie só em HTTPS (automático quando o proxy envia `X-Forwarded-Proto`) | automático |

Esqueceu a senha? Não há envio de e-mail; quem administra o servidor redefine:

```bash
npm run reset-password -- voce@exemplo.com "nova senha"
```

## Regras de cálculo

- Valores são inteiros em centavos. Parcelas que não dividem certo jogam a sobra nas primeiras.
- **Saldo** = saldo inicial + tudo que já entrou ou saiu até hoje. Nunca é digitado nem gravado; é sempre recalculado.
- **Comprometido no mês** = contas pendentes (inclusive atrasadas) + faturas que vencem até o fim do mês. **Livre** = saldo menos comprometido.
- **Mês de uma despesa** = data de vencimento, ou data da compra no cartão. Cada parcela conta no seu próprio mês.
- **Cartão**: a compra é o gasto; pagar a fatura só tira dinheiro da conta. Compra no dia do fechamento vai para a fatura seguinte. Mudar o fechamento não altera faturas já fechadas.
- **Investimentos** vão para uma conta de investimento: contam no patrimônio, não nas despesas.
- **Recorrências** são geradas até 12 meses à frente. Assinaturas futuras no cartão aparecem nas faturas, mas só ocupam o limite na data. Quinzenal = na data e 15 dias depois, todo mês.
- **Relatórios** consideram, por padrão, só o que já foi realizado.

## Estrutura

```
shared/   regras puras usadas nos dois lados: datas, dinheiro, faturas, texto livre
server/   API (Hono + SQLite): entries.ts grava, ledger.ts calcula, insights.ts analisa
web/      interface (React)
tests/    testes automáticos
```

`npm test` roda os testes e `npm run typecheck` verifica os tipos.

## Segurança

Senhas com scrypt, sessão em cookie `HttpOnly`, limite de tentativas de login, proteção contra CSRF, CSP e checagem de dono em todo registro. O banco e o backup **não são criptografados**: proteja o disco e guarde os backups com cuidado.
