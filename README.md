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

Deixe o terminal aberto: se ele fechar, o navegador mostra "conexão recusada". Abra http://localhost:3000 e crie sua conta. Os dados ficam na pasta `data/banco`, só neste computador; não se misturam com os da versão na internet.

Com Docker: `docker compose up -d --build`.

Para desenvolver, `npm run dev` recarrega a interface em http://localhost:5173.

## Na internet

- **Telas:** GitHub Pages, publicadas pelo fluxo `.github/workflows/site.yml` a cada envio para `main`, depois dos testes.
- **Servidor:** função `prumo` no Supabase (`supabase/functions/prumo`), que roda o mesmo código da pasta `server`.
- **Banco:** Postgres do Supabase, no esquema `prumo` (`supabase/migrations`). O esquema não é exposto pela API pública e tem RLS sem políticas: só a função acessa.

O código é público, os dados não. Não há senhas nem chaves neste repositório; a função recebe a conexão com o banco do próprio Supabase.

Para fechar novos cadastros depois de criar sua conta, rode no editor SQL do Supabase:

```sql
insert into prumo.config values ('allow_signup', '0') on conflict (key) do update set value = excluded.value;
```

Na função publicada, `supabase/functions/prumo/index.ts` lista os sites autorizados a chamar a API.

## Variáveis do servidor local

| Variável | Para quê | Padrão |
|---|---|---|
| `PORT` | Porta | `3000` |
| `HOST` | Endereço em que o servidor escuta | todos |
| `DATABASE_URL` | Usa um servidor Postgres já migrado, em vez do banco embutido | nenhum |
| `DATABASE_PATH` | Pasta do banco embutido | `data/banco` |
| `APP_TZ` | Fuso que define "hoje" | `America/Sao_Paulo` |
| `ALLOW_SIGNUP` | `0` bloqueia novos cadastros | aberto |
| `TRUST_PROXY` | `1` se houver proxy próprio na frente | desligado |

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
server/   API (Hono + Postgres): entries.ts grava, ledger.ts calcula, insights.ts analisa
web/      interface (React)
supabase/ banco (migrações) e função publicada
tests/    testes automáticos
```

`npm test` roda os testes e `npm run typecheck` verifica os tipos.

## Segurança

Senhas com scrypt, sessão de 30 dias por código aleatório (o banco guarda só o resumo dele), limite de tentativas de login, API restrita aos sites autorizados, CSP e checagem de dono em todo registro. O backup baixado **não é criptografado**: guarde-o com cuidado.
