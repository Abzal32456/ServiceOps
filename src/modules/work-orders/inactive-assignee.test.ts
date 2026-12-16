import { beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { createUser, deactivateUser } from "@/modules/users";
import { collide, contextFor, createOrg, seedDemoWorld } from "../../../tests/helpers";
import { assignWorkOrder, createWorkOrder, getWorkOrder, listWorkOrders, startWorkOrder } from "./service";

// A technician who was switched off keeps the work orders that were only assigned: the list marks them and can
// filter them, so the dispatcher can hand them to someone else.
let dispatcherA: AuthContext;
let dispatcherB: AuthContext;
let technicianA: AuthContext;
let technician2A: AuthContext;
let technicianB: AuthContext;
let world: Awaited<ReturnType<typeof seedDemoWorld>>;

async function order(dispatcher: AuthContext, assignee: AuthContext | null, title: string) {
  const customer = await createCustomer(dispatcher, { name: `Клиент ${title}` });
  const location = await createLocation(dispatcher, {
    customerId: customer.id,
    name: "Объект",
    address: "г. Алматы, ул. Абая 1",
  });
  const created = await createWorkOrder(dispatcher, { locationId: location.id, title });
  if (assignee) await assignWorkOrder(dispatcher, created.id, { assigneeId: assignee.userId });
  return created;
}

beforeEach(async () => {
  world = await seedDemoWorld();
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  dispatcherB = await contextFor(world.email(world.orgB, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  technicianB = await contextFor(world.email(world.orgB, "technician"));
  const second = world.orgA.users.filter((user) => user.role === "technician")[1]!;
  technician2A = await contextFor(second.email);
});

describe("work orders of a switched-off assignee", () => {
  it("are marked, and found by the filter, only when the assignee is inactive or no longer a technician", async () => {
    const held = await order(dispatcherA, technicianA, "Назначена отключённому");
    const fine = await order(dispatcherA, technician2A, "Назначена активному");
    await order(dispatcherA, null, "Без исполнителя");
    expect((await getWorkOrder(dispatcherA, held.id)).assigneeUnavailable).toBe(false);

    await db.user.update({ where: { id: technicianA.userId }, data: { isActive: false } });
    expect((await getWorkOrder(dispatcherA, held.id)).assigneeUnavailable).toBe(true);
    expect((await getWorkOrder(dispatcherA, fine.id)).assigneeUnavailable).toBe(false);

    const found = await listWorkOrders(dispatcherA, { assignee: "inactive" });
    expect(found.items.map((item) => item.id)).toEqual([held.id]);
    // Without the filter the work order is still in the list, marked.
    const all = await listWorkOrders(dispatcherA);
    expect(all.items.find((item) => item.id === held.id)?.assigneeUnavailable).toBe(true);

    // A technician who became a dispatcher counts the same way.
    await db.user.update({ where: { id: technicianA.userId }, data: { isActive: true, role: "dispatcher" } });
    expect((await listWorkOrders(dispatcherA, { assignee: "inactive" })).items.map((item) => item.id)).toEqual([
      held.id,
    ]);
  });

  it("can be handed to another technician, which clears the mark", async () => {
    const held = await order(dispatcherA, technicianA, "Передать");
    await db.user.update({ where: { id: technicianA.userId }, data: { isActive: false } });
    await assignWorkOrder(dispatcherA, held.id, { assigneeId: technician2A.userId });
    expect((await getWorkOrder(dispatcherA, held.id)).assigneeUnavailable).toBe(false);
    expect((await listWorkOrders(dispatcherA, { assignee: "inactive" })).items).toHaveLength(0);
  });

  it("never lists another organization's work orders, and an unknown filter value means no filter", async () => {
    await order(dispatcherB, technicianB, "Чужая");
    await db.user.update({ where: { id: technicianB.userId }, data: { isActive: false } });
    expect((await listWorkOrders(dispatcherA, { assignee: "inactive" })).items).toHaveLength(0);
    expect((await listWorkOrders(dispatcherB, { assignee: "inactive" })).items).toHaveLength(1);
    await order(dispatcherA, technician2A, "Своя");
    expect((await listWorkOrders(dispatcherA, { assignee: "everyone" })).items).toHaveLength(1);
  });

  it("includes started work too (the database allows it even though the admin tools refuse it)", async () => {
    const started = await order(dispatcherA, technicianA, "В работе");
    await startWorkOrder(technicianA, started.id);
    await db.user.update({ where: { id: technicianA.userId }, data: { isActive: false } });
    expect((await listWorkOrders(dispatcherA, { assignee: "inactive" })).items.map((item) => item.id)).toEqual([
      started.id,
    ]);
  });
});

describe("starting work and switching the technician off", () => {
  it("refuses a start from an account that was switched off (409 assignee_inactive) and leaves the order as it was", async () => {
    const held = await order(dispatcherA, technicianA, "Не начать");
    await db.user.update({ where: { id: technicianA.userId }, data: { isActive: false } });
    await expect(startWorkOrder(technicianA, held.id)).rejects.toMatchObject({
      status: 409,
      code: "assignee_inactive",
    });
    expect((await getWorkOrder(dispatcherA, held.id)).status).toBe("assigned");
    expect(await db.auditLog.count({ where: { entityId: held.id, action: "start" } })).toBe(0);
  });

  it("refuses a start from a user who is no longer a technician", async () => {
    const held = await order(dispatcherA, technicianA, "Роль сменилась");
    await db.user.update({ where: { id: technicianA.userId }, data: { role: "dispatcher" } });
    await expect(startWorkOrder(technicianA, held.id)).rejects.toMatchObject({ code: "assignee_inactive" });
  });

  it("when the start and the deactivation meet on the same work order, exactly one wins and the other gets a 409", async () => {
    // An ordinary organization: the demo organizations of the seed refuse to deactivate anybody.
    const org = await createOrg("Race");
    const admin = await contextFor(org.email);
    await createUser(admin, { email: "dispatcher@race.test", name: "Диспетчер Гонка", role: "dispatcher" });
    await createUser(admin, { email: "tech@race.test", name: "Техник Гонка", role: "technician" });
    const dispatcher = await contextFor("dispatcher@race.test");
    const technician = await contextFor("tech@race.test");
    const outcomes = { started: 0, deactivated: 0 };
    for (let round = 0; round < 8; round++) {
      await db.user.update({ where: { id: technician.userId }, data: { isActive: true } });
      const held = await order(dispatcher, technician, `Гонка ${round}`);
      const [start, deactivate] = await collide(
        held.id,
        () => startWorkOrder(technician, held.id),
        () => deactivateUser(admin, technician.userId),
      );
      const user = await db.user.findUniqueOrThrow({ where: { id: technician.userId } });
      const current = await getWorkOrder(dispatcher, held.id);
      if (start.status === "fulfilled") {
        // The start got there first: the technician stays active with the work in progress, the deactivation is refused.
        expect(deactivate).toMatchObject({
          status: "rejected",
          reason: { status: 409, code: "technician_has_work_in_progress" },
        });
        expect(user.isActive).toBe(true);
        expect(current.status).toBe("in_progress");
        outcomes.started += 1;
      } else {
        // The deactivation got there first: the account is off and the work was never started.
        expect(start.reason).toMatchObject({ status: 409, code: "assignee_inactive" });
        expect(deactivate.status).toBe("fulfilled");
        expect(user.isActive).toBe(false);
        expect(current.status).toBe("assigned");
        outcomes.deactivated += 1;
      }
      // The one thing that must never be true: started work held by a switched-off account.
      expect(current.status === "in_progress" && !user.isActive).toBe(false);
      // Clean up for the next round: the started order would block the next deactivation.
      await db.workOrder.update({ where: { id: held.id }, data: { status: "cancelled" } });
    }
    expect(outcomes.started + outcomes.deactivated).toBe(8);
  });
});
