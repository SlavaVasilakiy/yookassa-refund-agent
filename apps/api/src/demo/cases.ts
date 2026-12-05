export function demoCases(orderNumber: string, itemName: string) {
  const order = `Заказ ${orderNumber}.`;
  const item = `Хочу вернуть одну единицу товара «${itemName}».`;
  return [
    {
      id: "partial",
      title: "Частичный возврат",
      description: "Клиент уточняет заказ, товар и причину. Агент готовит заявку менеджеру.",
      messages: ["Здравствуйте, хочу вернуть покупку.", order, `${item} На товаре пятно.`],
      handoff: false,
    },
    {
      id: "handoff",
      title: "Нужен менеджер",
      description: "Причины пока нет. Менеджер получает проверенные данные и переписку.",
      messages: [`${order} ${item}`],
      handoff: true,
    },
    {
      id: "status",
      title: "Где мой возврат",
      description: "Агент проверяет доступную информацию о возврате через ЮKassa.",
      messages: [`Подскажите, когда поступит возврат по заказу ${orderNumber}?`],
      handoff: false,
    },
  ];
}

export type DemoCase = ReturnType<typeof demoCases>[number];

export function caseSummaries(cases: readonly DemoCase[]) {
  return cases.map(({ id, title, description }) => ({ id, title, description }));
}
