export type Nature = 'consumo' | 'investimento' | 'divida'
export interface DefaultCategory { name: string; icon: string; color: string; nature?: Nature; subs: string[] }
const l = (s: string) => s.split('|')

export const INCOME_CATEGORIES: DefaultCategory[] = ([
  ['Salário', 'briefcase', '#0aac23'], ['Horas extras', 'clock', '#00a888'], ['Adicional noturno', 'moon', '#9887ef'],
  ['Comissão', 'percent', '#338ced'], ['Bonificações', 'award', '#d28e05'], ['Participação nos lucros (PLR)', 'pie', '#e24d8b'],
  ['Vale-alimentação', 'cart', '#e76624'], ['Vale-refeição', 'food', '#eb6263'], ['Vale-transporte', 'bus', '#5f8fb0'],
  ['Freelances', 'laptop', '#338ced'], ['Trabalhos extras', 'hammer', '#a3874f'], ['Serviços prestados', 'wrench', '#5f8fb0'],
  ['Vendas de produtos', 'tag', '#d28e05'], ['Rendimentos de investimentos', 'trending', '#0aac23'], ['Aluguéis recebidos', 'home', '#e76624'],
  ['Pensões', 'users', '#9887ef'], ['Benefícios', 'shield', '#00a888'], ['Reembolsos', 'undo', '#7d8590'],
  ['Presentes em dinheiro', 'gift', '#e24d8b'], ['Outras receitas', 'more', '#7d8590'],
] as const).map(([name, icon, color]) => ({ name, icon, color, subs: [] }))

export const EXPENSE_CATEGORIES: DefaultCategory[] = [
  { name: 'Moradia', icon: 'home', color: '#338ced', subs: l('Aluguel|Financiamento imobiliário|Condomínio|IPTU|Água|Energia elétrica|Gás|Internet|Telefone|Manutenção da residência|Móveis|Eletrodomésticos|Produtos de limpeza|Jardinagem|Segurança residencial') },
  { name: 'Alimentação', icon: 'food', color: '#e76624', subs: l('Supermercado|Açougue|Padaria|Hortifrúti|Restaurantes|Lanches|Delivery|Cafeterias|Bebidas|Alimentação no trabalho') },
  { name: 'Transporte', icon: 'car', color: '#00a888', subs: l('Combustível|Ônibus|Trem|Metrô|Aplicativos de transporte|Táxi|Estacionamento|Pedágios|IPVA|Seguro do veículo|Licenciamento|Manutenção|Pneus|Lavagem|Financiamento do veículo|Multas') },
  { name: 'Saúde', icon: 'health', color: '#eb6263', subs: l('Plano de saúde|Consultas médicas|Exames|Dentista|Medicamentos|Farmácia|Óculos e lentes|Fisioterapia|Psicólogo|Academia terapêutica|Emergências médicas') },
  { name: 'Educação', icon: 'education', color: '#9887ef', subs: l('Faculdade|Escola|Cursos profissionalizantes|Cursos online|Idiomas|Material escolar|Livros|Apostilas|Mensalidades|Certificações|Treinamentos') },
  { name: 'Assinaturas e serviços digitais', icon: 'subscription', color: '#e24d8b', subs: l('Netflix|Spotify|YouTube Premium|Amazon Prime|Disney+|HBO Max|iCloud|Google One|Microsoft 365|Aplicativos pagos|Armazenamento em nuvem|Softwares|Jogos e serviços digitais') },
  { name: 'Compras pessoais', icon: 'bag', color: '#d28e05', subs: l('Roupas|Calçados|Perfumes|Cosméticos|Produtos de higiene|Acessórios|Eletrônicos|Celulares|Computadores|Presentes|Utensílios pessoais') },
  { name: 'Lazer e entretenimento', icon: 'ticket', color: '#0aac23', subs: l('Cinema|Shows|Festas|Bares|Viagens|Hotéis|Passeios|Jogos|Eventos|Hobbies|Esportes|Assinaturas de entretenimento') },
  { name: 'Família e dependentes', icon: 'users', color: '#5f8fb0', subs: l('Ajuda financeira aos pais|Despesas com filhos|Escola dos filhos|Pensão alimentícia|Fraldas|Roupas infantis|Cuidados com familiares|Mesada|Despesas compartilhadas') },
  { name: 'Pets', icon: 'paw', color: '#a3874f', subs: l('Ração|Veterinário|Vacinas|Medicamentos|Banho e tosa|Brinquedos|Acessórios|Hospedagem') },
  { name: 'Impostos, taxas e serviços financeiros', icon: 'receipt', color: '#b0606f', subs: l('Imposto de Renda|Taxas bancárias|Anuidade de cartão|Juros|IOF|Tarifas|Multas|Taxas administrativas|Custos de transferência') },
  { name: 'Dívidas e empréstimos', icon: 'landmark', color: '#c0532f', nature: 'divida', subs: l('Empréstimo pessoal|Empréstimo consignado|Empréstimo CLT|Financiamentos|Parcelamentos|Renegociações|Pagamento de dívidas|Juros de dívidas') },
  { name: 'Investimentos e reservas', icon: 'trending', color: '#2f9e8f', nature: 'investimento', subs: l('Reserva de emergência|Poupança|CDB|Tesouro Direto|Fundos de investimento|Ações|ETFs|Previdência privada|Criptomoedas') },
  { name: 'Outros', icon: 'more', color: '#7d8590', subs: l('Doações|Contribuições|Despesas inesperadas|Reparos emergenciais|Gastos diversos') },
]

export const PAYMENT_METHODS = {
  pix: 'Pix', debito: 'Cartão de débito', credito: 'Cartão de crédito', dinheiro: 'Dinheiro', boleto: 'Boleto',
  transferencia: 'Transferência', debito_automatico: 'Débito automático', vale: 'Vale / benefício', outro: 'Outro',
} as const
export type PaymentMethod = keyof typeof PAYMENT_METHODS

export const ACCOUNT_TYPES = {
  corrente: 'Conta corrente', poupanca: 'Conta poupança', digital: 'Carteira digital', dinheiro: 'Dinheiro em espécie',
  beneficio: 'Vale / benefício', investimento: 'Investimento / reserva',
} as const
export const DEBT_TYPES = ['Empréstimo pessoal', 'Empréstimo consignado', 'Empréstimo CLT', 'Financiamentos', 'Parcelamentos', 'Renegociações', 'Pagamento de dívidas'] as const
export const CURRENCIES = { BRL: 'Real (R$)', USD: 'Dólar (US$)', EUR: 'Euro (€)', GBP: 'Libra (£)', ARS: 'Peso argentino', PYG: 'Guarani' } as const
