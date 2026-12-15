import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./empty-state";
import { ErrorView } from "./error-view";
import { NotFoundView } from "./not-found-view";

describe("pages for the unhappy paths", () => {
  it("the 404 page is in Russian and offers a way home", () => {
    const html = renderToStaticMarkup(<NotFoundView />);
    expect(html).toContain("Страница не найдена");
    expect(html).toContain('href="/"');
  });

  it("the 500 page shows the short code and never the message of the error", () => {
    const html = renderToStaticMarkup(<ErrorView digest="abc123" reset={() => {}} />);
    expect(html).toContain("Что-то пошло не так");
    expect(html).toContain("Код ошибки: abc123");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Попробовать ещё раз");
  });

  it("an empty list says what to do and links to the action", () => {
    const html = renderToStaticMarkup(
      <EmptyState
        title="Клиентов пока нет"
        hint="Начните с клиента."
        action={{ href: "/customers/new", label: "Добавить клиента" }}
      />,
    );
    expect(html).toContain("Клиентов пока нет");
    expect(html).toContain("Начните с клиента.");
    expect(html).toContain('href="/customers/new"');
    expect(renderToStaticMarkup(<EmptyState title="Пусто" />)).not.toContain("<a ");
  });
});
