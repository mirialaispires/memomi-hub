const cents = (value) => {
  const raw = String(value ?? '');
  const match = raw.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    const amount = Number(value);
    return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
  }
  const fraction = match[2] ?? '';
  const wholeCents = BigInt(match[1]) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'));
  const rounded = fraction.length > 2 && Number(fraction[2]) >= 5 ? wholeCents + 1n : wholeCents;
  return Number(rounded);
};
const sum = (items, getter) => items.reduce((total, item) => total + getter(item), 0);
const paidSale = (sale) => sale?.status === 'paid'
  && !sale.cancelledAt
  && !['cancelled', 'refunded', 'partially_refunded'].includes(sale.status);
const dateKey = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '').slice(0, 10))
  ? String(value).slice(0, 10)
  : null;
const monthKey = (value) => dateKey(value)?.slice(0, 7) ?? null;
const ratio = (numerator, denominator) => denominator > 0 ? numerator / denominator : null;
const percentage = (value) => value == null ? null : value * 100;
const orderKeys = (sale) => [sale.id, sale.externalId].filter((value) => value != null).map(String);

function monthStart(date, offset) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

function keyForMonth(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function transactionMonthTotals(transactions, sales, key) {
  const monthTransactions = transactions.filter((item) => monthKey(item.date) === key && item.status === 'paid');
  const monthSales = sales.filter((sale) => monthKey(sale.date) === key && paidSale(sale));
  const paidSalesCents = sum(monthSales, (sale) => cents(sale.total));
  const paidSaleKeys = new Set(monthSales.flatMap(orderKeys));
  const manualIncomeCents = sum(
    monthTransactions.filter((item) => item.type === 'income'
      && (!item.linkedOrderId || !paidSaleKeys.has(String(item.linkedOrderId)))),
    (item) => cents(item.amount),
  );
  const expenseTransactions = monthTransactions.filter((item) => item.type === 'expense');
  return {
    revenueCents: paidSalesCents + manualIncomeCents,
    salesRevenueCents: paidSalesCents,
    expensesCents: sum(expenseTransactions, (item) => cents(item.amount)),
    fixedExpensesCents: sum(expenseTransactions.filter((item) => item.costBehavior === 'fixed'), (item) => cents(item.amount)),
    variableExpensesCents: sum(expenseTransactions.filter((item) => item.costBehavior === 'variable'), (item) => cents(item.amount)),
    hasUnclassifiedExpenses: expenseTransactions.some((item) => !item.costBehavior || item.costBehavior === 'unknown'),
    expenseEntries: expenseTransactions.length,
  };
}

function forecast(months, cashBalanceCents, recurringExpensesCents) {
  if (months.length < 3 || months.some((item) => item.revenueCents <= 0 || item.expenseEntries === 0)) {
    return {
      available: false,
      reason: 'São necessários pelo menos três meses completos com receita realizada e despesas registradas.',
    };
  }
  const results = months.map((item) => item.revenueCents - item.expensesCents);
  const optimistic = months[results.indexOf(Math.max(...results))];
  const pessimistic = months[results.indexOf(Math.min(...results))];
  const baseline = {
    revenueCents: Math.round(sum(months, (item) => item.revenueCents) / months.length),
    expensesCents: Math.max(
      recurringExpensesCents,
      Math.round(sum(months, (item) => item.expensesCents) / months.length),
    ),
  };
  const scenarios = {
    optimistic: { revenueCents: optimistic.revenueCents, expensesCents: Math.max(recurringExpensesCents, optimistic.expensesCents) },
    baseline,
    pessimistic: { revenueCents: pessimistic.revenueCents, expensesCents: Math.max(recurringExpensesCents, pessimistic.expensesCents) },
  };
  const horizons = [1, 3, 6];
  return {
    available: true,
    method: 'A média e os cenários usam os três últimos meses completos registrados; melhor e pior usam meses observados, sem extrapolar crescimento.',
    scenarios: Object.fromEntries(Object.entries(scenarios).map(([scenario, values]) => [
      scenario,
      horizons.map((monthCount) => ({
        months: monthCount,
        revenueCents: values.revenueCents * monthCount,
        expensesCents: values.expensesCents * monthCount,
        operatingResultCents: (values.revenueCents - values.expensesCents) * monthCount,
        projectedCashBalanceCents: cashBalanceCents == null
          ? null
          : cashBalanceCents + (values.revenueCents - values.expensesCents) * monthCount,
      })),
    ])),
  };
}

export function analyzeFinancials({
  transactions = [],
  sales = [],
  products = [],
  cashBalance = null,
  now = new Date(),
  selectedPeriod = '',
} = {}) {
  const selectedTransactions = transactions.filter((item) =>
    !selectedPeriod || monthKey(item.date) === selectedPeriod);
  const paidTransactions = selectedTransactions.filter((item) => item.status === 'paid');
  const paidSales = sales.filter((sale) =>
    paidSale(sale) && (!selectedPeriod || monthKey(sale.date) === selectedPeriod));
  const nuvemshopSales = paidSales.filter((sale) => sale.source === 'nuvemshop');
  const localSales = paidSales.filter((sale) => sale.source !== 'nuvemshop');
  const nuvemshopRevenueCents = sum(nuvemshopSales, (sale) => cents(sale.total));
  const localSalesRevenueCents = sum(localSales, (sale) => cents(sale.total));
  const manualIncome = paidTransactions.filter((item) => item.type === 'income');
  const manualExpenses = paidTransactions.filter((item) => item.type === 'expense');
  const paidKeys = new Set(paidSales.flatMap(orderKeys));
  const unlinkedManualIncomeCents = sum(manualIncome.filter((item) =>
    !item.linkedOrderId || !paidKeys.has(String(item.linkedOrderId))), (item) => cents(item.amount));
  const manualIncomeCents = sum(manualIncome, (item) => cents(item.amount));
  const manualExpenseCents = sum(manualExpenses, (item) => cents(item.amount));
  const consolidatedRevenueCents = nuvemshopRevenueCents + localSalesRevenueCents + unlinkedManualIncomeCents;
  const fixedExpensesCents = sum(manualExpenses.filter((item) => item.costBehavior === 'fixed'), (item) => cents(item.amount));
  const variableExpensesCents = sum(manualExpenses.filter((item) => item.costBehavior === 'variable'), (item) => cents(item.amount));
  const unknownExpenses = manualExpenses.some((item) => !item.costBehavior || item.costBehavior === 'unknown');
  const completedMonths = Array.from({ length: 3 }, (_, index) => keyForMonth(monthStart(now, index - 3)))
    .map((key) => ({ month: key, ...transactionMonthTotals(transactions, sales, key) }));
  const monthlyTrend = Array.from({ length: 6 }, (_, index) => {
    const month = monthStart(now, index - 5);
    return { month: keyForMonth(month), ...transactionMonthTotals(transactions, sales, keyForMonth(month)) };
  });
  const previousMonth = completedMonths[1];
  const latestMonth = completedMonths[2];
  const revenueGrowth = previousMonth?.revenueCents > 0
    ? (latestMonth.revenueCents - previousMonth.revenueCents) / previousMonth.revenueCents
    : null;
  const previousExpenseRatio = previousMonth?.revenueCents > 0
    ? previousMonth.expensesCents / previousMonth.revenueCents
    : null;
  const currentExpenseRatio = latestMonth?.revenueCents > 0
    ? latestMonth.expensesCents / latestMonth.revenueCents
    : null;
  const contributionMarginRate = manualExpenses.length > 0 && !unknownExpenses && consolidatedRevenueCents > 0
    ? ratio(consolidatedRevenueCents - variableExpensesCents, consolidatedRevenueCents)
    : null;
  const averageOrderCents = paidSales.length
    ? Math.round(sum(paidSales, (sale) => cents(sale.total)) / paidSales.length)
    : null;
  const monthlyFixedExpenseCents = completedMonths.length === 3
    && completedMonths.every((item) => item.revenueCents > 0
      && item.expenseEntries > 0 && !item.hasUnclassifiedExpenses)
    ? Math.round(sum(completedMonths, (item) => item.fixedExpensesCents) / 3)
    : null;
  const historyRevenueCents = sum(completedMonths, (item) => item.revenueCents);
  const historyVariableCostCents = sum(completedMonths, (item) => item.variableExpensesCents);
  const historyContributionMargin = monthlyFixedExpenseCents != null && historyRevenueCents > 0
    ? (historyRevenueCents - historyVariableCostCents) / historyRevenueCents
    : null;
  const breakEvenCents = historyContributionMargin > 0 && monthlyFixedExpenseCents != null
    ? Math.ceil(monthlyFixedExpenseCents / historyContributionMargin)
    : null;
  const cashBalanceCents = cashBalance == null ? null : cents(cashBalance);
  const averageMonthlyExpensesCents = completedMonths.length === 3
    ? Math.round(sum(completedMonths, (item) => item.expensesCents) / 3)
    : null;
  const expenseCategories = new Map();
  manualExpenses.forEach((item) => {
    expenseCategories.set(item.category, (expenseCategories.get(item.category) ?? 0) + cents(item.amount));
  });
  const largestExpenseCategories = [...expenseCategories.entries()]
    .map(([category, amountCents]) => ({
      category,
      amountCents,
      revenueShare: consolidatedRevenueCents > 0 ? amountCents / consolidatedRevenueCents : null,
    }))
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 5);

  const sufficientHealthData = completedMonths.length === 3
    && completedMonths.every((item) => item.revenueCents > 0 && item.expenseEntries > 0);
  const healthInsights = [];
  if (!sufficientHealthData) {
    healthInsights.push({
      status: 'unavailable',
      title: 'Dados insuficientes para uma avaliação confiável',
      detail: 'Registre receitas e despesas de pelo menos três meses completos. A análise considera somente os dados informados.',
    });
  } else {
    healthInsights.push({
      status: revenueGrowth > 0 ? 'positive' : revenueGrowth < 0 ? 'attention' : 'neutral',
      title: revenueGrowth > 0 ? 'Receita em crescimento' : revenueGrowth < 0 ? 'Receita em queda' : 'Receita estável',
      detail: `Variação entre os dois últimos meses completos: ${percentage(revenueGrowth).toFixed(1)}%.`,
    });
    if (previousExpenseRatio != null && currentExpenseRatio != null) {
      const expenseRatioChange = currentExpenseRatio - previousExpenseRatio;
      healthInsights.push({
        status: expenseRatioChange > 0.01 ? 'attention' : expenseRatioChange < -0.01 ? 'positive' : 'neutral',
        title: expenseRatioChange > 0.01 ? 'Despesas cresceram mais que a receita' : 'Relação despesas/receita estável ou menor',
        detail: `A proporção registrada passou de ${percentage(previousExpenseRatio).toFixed(1)}% para ${percentage(currentExpenseRatio).toFixed(1)}%.`,
      });
    }
    const previousOperatingMargin = ratio(
      previousMonth.revenueCents - previousMonth.expensesCents,
      previousMonth.revenueCents,
    );
    const latestOperatingMargin = ratio(
      latestMonth.revenueCents - latestMonth.expensesCents,
      latestMonth.revenueCents,
    );
    healthInsights.push({
      status: latestOperatingMargin > previousOperatingMargin
        ? 'positive'
        : latestOperatingMargin < previousOperatingMargin ? 'attention' : 'neutral',
      title: latestOperatingMargin > previousOperatingMargin
        ? 'Margem operacional registrada melhorou'
        : latestOperatingMargin < previousOperatingMargin
          ? 'Margem operacional registrada piorou'
          : 'Margem operacional registrada estável',
      detail: `Comparação após despesas informadas: ${percentage(previousOperatingMargin).toFixed(1)}% no mês anterior e ${percentage(latestOperatingMargin).toFixed(1)}% no último mês completo.`,
    });
    const latestResult = latestMonth.revenueCents - latestMonth.expensesCents;
    healthInsights.push({
      status: latestResult > 0 ? 'positive' : 'attention',
      title: latestResult > 0 ? 'Resultado operacional registrado positivo' : 'Resultado operacional registrado não positivo',
      detail: `Receita realizada menos despesas registradas no último mês completo: ${latestResult / 100}.`,
    });
    if (breakEvenCents != null) {
      healthInsights.push({
        status: latestMonth.revenueCents >= breakEvenCents ? 'positive' : 'attention',
        title: latestMonth.revenueCents >= breakEvenCents
          ? 'Receita acima do ponto de equilíbrio estimado'
          : 'Receita abaixo do ponto de equilíbrio estimado',
        detail: `Última receita mensal registrada de ${latestMonth.revenueCents / 100}; equilíbrio estimado de ${breakEvenCents / 100}.`,
      });
    }
    if (cashBalanceCents != null && averageMonthlyExpensesCents > 0) {
      const coverage = cashBalanceCents / averageMonthlyExpensesCents;
      healthInsights.push({
        status: coverage >= 3 ? 'positive' : coverage < 1 ? 'attention' : 'neutral',
        title: coverage >= 3
          ? 'Reserva informada cobre ao menos três meses'
          : coverage < 1
            ? 'Reserva informada cobre menos de um mês'
            : 'Reserva informada cobre entre um e três meses',
        detail: `Regra indicativa baseada no saldo informado e na média de despesas registradas: ${coverage.toFixed(1)} meses.`,
      });
    }
  }

  const recurringMonthlyExpensesCents = sum(transactions.filter((item) =>
    item.type === 'expense' && item.recurring), (item) => {
    const monthsPerOccurrence = { weekly: 12 / 52, monthly: 1, quarterly: 3, yearly: 12 };
    const divisor = monthsPerOccurrence[item.recurrenceFrequency] ?? 1;
    return Math.round(cents(item.amount) / divisor);
  });
  return {
    selectedPeriod: selectedPeriod || 'all',
    sources: {
      nuvemshopRevenueCents,
      localSalesRevenueCents,
      manualIncomeCents,
      unlinkedManualIncomeCents,
      manualExpenseCents,
      consolidatedRevenueCents,
      duplicateManualIncomeExcludedCents: manualIncomeCents - unlinkedManualIncomeCents,
      paidNuvemshopOrders: nuvemshopSales.length,
      paidOrders: paidSales.length,
    },
    profitability: {
      grossProfitCents: null,
      grossProfitAvailable: false,
      grossProfitReason: 'O cadastro atual de produtos não possui custo unitário; lucro bruto e margem bruta não podem ser calculados sem esse dado.',
      operatingResultCents: consolidatedRevenueCents - manualExpenseCents,
      operatingResultIsPartial: true,
      operatingResultReason: 'Resultado após despesas manuais registradas; pode não incluir custo de mercadoria, impostos, taxas ou despesas não lançadas.',
      operatingMargin: ratio(consolidatedRevenueCents - manualExpenseCents, consolidatedRevenueCents),
      contributionMarginCents: contributionMarginRate == null
        ? null
        : consolidatedRevenueCents - variableExpensesCents,
      contributionMargin: contributionMarginRate,
      contributionMarginReason: unknownExpenses
        ? 'Classifique todas as despesas como fixas ou variáveis para calcular a margem de contribuição.'
        : null,
      estimatedNetProfitCents: null,
      netProfitReason: 'Lucro líquido indisponível: custos de mercadoria, impostos e taxas não estão registrados de forma estruturada.',
      fixedExpensesCents,
      variableExpensesCents,
      unknownExpensesCents: manualExpenseCents - fixedExpensesCents - variableExpensesCents,
      breakEvenRevenueCents: breakEvenCents,
      breakEvenReason: breakEvenCents == null
        ? 'Ponto de equilíbrio indisponível até haver histórico de despesas fixas, variáveis classificadas e receita positiva.'
        : null,
    },
    activity: {
      monthlyRevenueGrowth: revenueGrowth,
      expenseToRevenueRatio: ratio(manualExpenseCents, consolidatedRevenueCents),
      averageOrderValueCents: averageOrderCents,
      paidCashInflowsCents: consolidatedRevenueCents,
      paidCashOutflowsCents: manualExpenseCents,
      pendingInflowsCents: sum(selectedTransactions.filter((item) => item.type === 'income' && item.status === 'pending'), (item) => cents(item.amount)),
      pendingOutflowsCents: sum(selectedTransactions.filter((item) => item.type === 'expense' && item.status === 'pending'), (item) => cents(item.amount)),
    },
    liquidity: {
      cashBalanceCents,
      workingCapitalCents: null,
      workingCapitalReason: 'Capital de giro indisponível: ativos circulantes e passivos de curto prazo não são registrados no sistema.',
      cashReserveCoverageMonths: cashBalanceCents != null && averageMonthlyExpensesCents > 0
        ? cashBalanceCents / averageMonthlyExpensesCents
        : null,
      cashReserveReason: cashBalanceCents == null
        ? 'Informe o saldo disponível para estimar a cobertura de caixa.'
        : averageMonthlyExpensesCents == null || averageMonthlyExpensesCents === 0
          ? 'São necessários três meses completos de despesas registradas para calcular a cobertura.'
          : null,
    },
    largestExpenseCategories,
    monthlyTrend,
    health: { status: sufficientHealthData ? 'assessed' : 'insufficient', insights: healthInsights },
    forecast: forecast(completedMonths, cashBalanceCents, recurringMonthlyExpensesCents),
    assumptions: [
      'Somente vendas explicitamente marcadas como pagas entram na receita de pedidos; canceladas, pendentes e demais status não entram.',
      'Receitas manuais permanecem separadas; quando vinculadas a um pedido já pago, não são somadas novamente no consolidado.',
      'Despesas e receitas manuais entram nos fluxos realizados somente com status pago/recebido.',
      'Projeções usam somente os três meses completos registrados e representam estimativas, não garantias.',
      'Estoque, pedidos e registros Nuvemshop não são alterados pelos lançamentos manuais.',
    ],
  };
}

export function simulateFinancialScenario({
  monthlyRevenue,
  fixedExpenses,
  variableCostPercent,
  processingFeePercent,
  taxPercent,
  growthPercent,
  declinePercent,
}) {
  const required = [monthlyRevenue, fixedExpenses, variableCostPercent, processingFeePercent, taxPercent, growthPercent, declinePercent];
  if (required.some((value) => value == null || value === '' || !Number.isFinite(Number(value)))) return null;
  const values = required.map(Number);
  const [revenue, fixed, variableRate, feeRate, taxRate, growthRate, declineRate] = values;
  if (revenue < 0 || fixed < 0 || variableRate < 0 || feeRate < 0 || taxRate < 0
    || growthRate < 0 || declineRate < 0 || variableRate + feeRate + taxRate >= 100
    || growthRate > 1000 || declineRate > 100) return null;

  const monthlyRevenueCents = cents(revenue);
  const fixedExpensesCents = cents(fixed);
  const totalVariableRate = variableRate + feeRate + taxRate;
  const totalVariableCostCents = Math.round(monthlyRevenueCents * totalVariableRate / 100);
  const profitCents = monthlyRevenueCents - fixedExpensesCents - totalVariableCostCents;
  const contributionRate = 1 - totalVariableRate / 100;
  const breakEvenRevenueCents = contributionRate > 0 ? Math.ceil(fixedExpensesCents / contributionRate) : null;
  const projected = (rate) => {
    const projectedRevenueCents = Math.round(monthlyRevenueCents * (1 + rate / 100) ** 3);
    const projectedVariableCents = Math.round(projectedRevenueCents * totalVariableRate / 100);
    return {
      revenueCents: projectedRevenueCents,
      profitCents: projectedRevenueCents - fixedExpensesCents - projectedVariableCents,
    };
  };
  return {
    profitCents,
    profitMargin: monthlyRevenueCents > 0 ? profitCents / monthlyRevenueCents : null,
    contributionMargin: contributionRate,
    breakEvenRevenueCents,
    monthlySustainability: profitCents >= 0 ? 'above-break-even' : 'below-break-even',
    threeMonthGrowth: projected(growthRate),
    threeMonthDecline: projected(-declineRate),
  };
}
