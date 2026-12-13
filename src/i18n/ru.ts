/**
 * All user-facing strings (UI is Russian in Phase 1). Kept in one file so an i18n
 * library can be wrapped around it later if a second language is ever needed.
 */
export const ru = {
  appName: "ServiceOps",
  roles: { admin: "Администратор", dispatcher: "Диспетчер", technician: "Техник" },
  auth: {
    loginTitle: "Вход",
    loginSubtitle: "Войдите в свою организацию",
    signupTitle: "Регистрация организации",
    signupSubtitle: "Создайте организацию и учётную запись администратора",
    organizationName: "Название организации",
    name: "Ваше имя",
    email: "Email",
    password: "Пароль",
    passwordHint: "Не короче 8 символов",
    loginSubmit: "Войти",
    signupSubmit: "Создать организацию",
    noAccount: "Нет организации?",
    haveAccount: "Уже зарегистрированы?",
    logout: "Выйти",
    submitting: "Подождите…",
  },
  dashboard: {
    title: "Панель управления",
    welcome: (name: string) => `Здравствуйте, ${name}!`,
    organization: "Организация",
    role: "Роль",
    placeholder: "Здесь появятся заявки. Следующие шаги: клиенты, объекты, оборудование.",
  },
  errors: {
    invalid_credentials: "Неверный email или пароль",
    email_taken: "Этот email уже зарегистрирован",
    invalid_email: "Некорректный email",
    password_too_short: "Пароль должен быть не короче 8 символов",
    too_short: "Слишком короткое значение",
    too_long: "Слишком длинное значение",
    required: "Обязательное поле",
    unauthorized: "Требуется вход",
    forbidden: "Недостаточно прав",
    bad_origin: "Запрос отклонён из соображений безопасности",
    invalid_json: "Некорректный запрос",
    validation_failed: "Проверьте введённые данные",
    internal_error: "Что-то пошло не так. Попробуйте ещё раз",
    network: "Нет связи с сервером",
  } as Record<string, string>,
} as const;

export function errorMessage(code: string | undefined): string {
  return (code && ru.errors[code]) || ru.errors["internal_error"]!;
}
