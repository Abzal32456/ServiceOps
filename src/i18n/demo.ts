/**
 * Strings of the demo mode only. Kept out of ru.ts on purpose: ru.ts is imported by almost every client component, and a
 * deployment without DEMO_MODE must not ship these texts to a browser (tests/demo-mode.integration.test.ts checks it).
 */
export const demoText = {
  bannerTitle: "Демо-данные.",
  banner: "Публичный доступ, все данные выдуманные и периодически сбрасываются. Не вводите настоящие сведения.",
  tourTitle: "Весь сценарий за две минуты",
  tourSteps: [
    "Откройте новую заявку в списке «Заявки» и назначьте на неё техника.",
    "Выйдите и войдите как техник: заявка в его списке «Мои заявки». Начните работу, заполните чек-лист, добавьте фото, завершите.",
    "Войдите снова как диспетчер: у завершённой заявки откройте клиентский отчёт и ссылку для клиента.",
    "Откройте любой агрегат: там QR-код и история обслуживания.",
  ],
  quickTitle: "Быстрый вход в демо",
  filled: "Данные подставлены в форму ниже, нажмите «Войти».",
  quickHint: "Кнопка подставит email и пароль в форму, затем нажмите «Войти».",
  admin: "Войти как администратор",
  dispatcher: "Войти как диспетчер",
  technician: "Войти как техник",
};

/** The demo accounts of the first demo organization (src/seed/demo-data.ts). Public, fictional, reserved .test domain. */
export const DEMO_ACCOUNTS = [
  { role: "dispatcher", email: "dispatcher@sever-klimat.test" },
  { role: "technician", email: "technician@sever-klimat.test" },
  { role: "admin", email: "admin@sever-klimat.test" },
] as const;
