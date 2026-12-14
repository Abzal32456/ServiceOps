import Link from "next/link";
import { ListControls, Pager } from "@/components/list/list-controls";
import { readListParams } from "@/components/list/search-params";
import { buttonVariants } from "@/components/ui/button";
import { ru } from "@/i18n/ru";
import { listCustomers } from "@/modules/customers";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  const params = readListParams(await searchParams);
  const page = await listCustomers(auth, params);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{ru.customers.title}</h1>
        {can(auth, "customer:write") ? (
          <Link href="/customers/new" className={buttonVariants({ size: "sm" })}>
            {ru.customers.add}
          </Link>
        ) : null}
      </div>
      <ListControls basePath="/customers" params={params} />
      {page.items.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center">
          {params.q
            ? ru.common.empty
            : params.status === "archived"
              ? ru.customers.emptyArchived
              : ru.customers.emptyActive}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {page.items.map((customer) => (
            <li key={customer.id}>
              <Link href={`/customers/${customer.id}`} className="hover:bg-muted flex flex-col gap-0.5 px-3 py-3">
                <span className="font-medium break-words">{customer.name}</span>
                {customer.contactName || customer.phone ? (
                  <span className="text-muted-foreground text-sm break-words">
                    {[customer.contactName, customer.phone].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pager basePath="/customers" params={params} page={page} />
    </section>
  );
}
