/* ==========================================================
   constants.js — textos e classes usados em mais de um módulo
   (clientes, vendas, dashboard, relatórios...)
   ========================================================== */

export const PAYMENT_LABELS = {
  pix: 'Pix',
  card: 'Cartão',
  cash: 'Dinheiro',
  other: 'Outro',
};

// label = texto mostrado | badge = classe visual (o texto sempre aparece, não só a cor)
export const SALE_STATUS = {
  paid:       { label: 'Pago',        badge: 'badge--ok' },
  pending:    { label: 'Pendente',    badge: 'badge--low' },
  cancelled:  { label: 'Cancelado',   badge: 'badge--out' },
  processing: { label: 'Processando', badge: 'badge--neutral' },
  refunded:   { label: 'Reembolsado', badge: 'badge--out' },
  partially_refunded: { label: 'Parcialmente reembolsado', badge: 'badge--low' },
};
