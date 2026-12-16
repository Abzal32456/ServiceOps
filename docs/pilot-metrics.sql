-- Pilot metrics for ONE organization (docs/PILOT.md, stage 4). Read-only: only SELECT.
--
-- Run it in the pilot deployment's database with psql, passing the organization id and the first day of the period:
--   psql "$DATABASE_URL" -v org="'<organization id>'" -v from="'2027-01-01'" -f docs/pilot-metrics.sql
-- (the quotes inside the quotes are needed: psql pastes the value as written). The organization id is the first query below.
-- The output holds the company's business data: do not paste it into chats.
--
-- What the product can and cannot measure today is explained in docs/PILOT.md. In short: there is no SLA engine, no planned-
-- maintenance schedule and no "report sent to the customer" event, so those metrics of docs/PLAN.md are replaced by the closest
-- honest numbers below, or marked as measured by hand.

\echo '--- 0. Organizations (pick the id of the pilot company)'
SELECT id, name, created_at::date AS created, is_demo FROM organization ORDER BY created_at;

\echo '--- 1. Work orders in the period by status'
SELECT status, count(*) AS work_orders
FROM work_order
WHERE organization_id = :org AND created_at >= :from
GROUP BY status
ORDER BY status;

\echo '--- 2. Time to handle a request: from creation to the first assignment, minutes (the dispatcher''s speed)'
WITH first_assign AS (
  SELECT entity_id AS work_order_id, min(created_at) AS assigned_at
  FROM audit_log
  WHERE organization_id = :org AND entity_type = 'work_order' AND action = 'assign'
  GROUP BY entity_id
)
SELECT count(*) AS work_orders,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.assigned_at - w.created_at) / 60))::numeric, 1) AS median_minutes,
       round((percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM a.assigned_at - w.created_at) / 60))::numeric, 1) AS p90_minutes
FROM work_order w
JOIN first_assign a ON a.work_order_id = w.id
WHERE w.organization_id = :org AND w.created_at >= :from;

\echo '--- 3. Reaction time by priority: from creation to the technician starting work, minutes (replaces "SLA violations": no SLA engine yet)'
SELECT priority,
       count(*) AS started,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM started_at - created_at) / 60))::numeric, 1) AS median_minutes,
       round((max(extract(epoch FROM started_at - created_at) / 60))::numeric, 1) AS worst_minutes
FROM work_order
WHERE organization_id = :org AND created_at >= :from AND started_at IS NOT NULL
GROUP BY priority
ORDER BY array_position(ARRAY['emergency', 'high', 'normal', 'low'], priority::text);

\echo '--- 4. Documentation quality of completed work orders (the share with a report, a submitted checklist and photos)'
SELECT count(*) AS completed,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM report r WHERE r.work_order_id = w.id)) AS with_report,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM checklist_result c WHERE c.work_order_id = w.id AND c.submitted_at IS NOT NULL)) AS with_checklist,
       count(*) FILTER (WHERE (SELECT count(*) FROM attachment a WHERE a.work_order_id = w.id) >= 1) AS with_photos,
       round(100.0 * count(*) FILTER (WHERE EXISTS (SELECT 1 FROM report r WHERE r.work_order_id = w.id)) / NULLIF(count(*), 0), 0) AS pct_with_report
FROM work_order w
WHERE w.organization_id = :org AND w.created_at >= :from AND w.status = 'completed';

\echo '--- 5. From completion to the report, seconds (the report is built automatically on completion, so expect seconds; what matters is when the customer got it: ask, it is not recorded)'
SELECT count(*) AS reports,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.created_at - w.completed_at)))::numeric, 1) AS median_seconds,
       round((max(extract(epoch FROM r.created_at - w.completed_at)))::numeric, 1) AS worst_seconds
FROM report r
JOIN work_order w ON w.id = r.work_order_id
WHERE r.organization_id = :org AND r.version = 1 AND w.created_at >= :from AND w.completed_at IS NOT NULL;

\echo '--- 6. Time on site: from start to completion, minutes (for context, not a goal)'
SELECT count(*) AS completed,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM completed_at - started_at) / 60))::numeric, 0) AS median_minutes
FROM work_order
WHERE organization_id = :org AND created_at >= :from AND status = 'completed' AND started_at IS NOT NULL AND completed_at IS NOT NULL;

\echo '--- 7. Work by checklist template (the closest thing to "planned maintenance done": there is no schedule, so what SHOULD have been done is counted by hand)'
SELECT c.template_name, count(*) AS work_orders, count(*) FILTER (WHERE w.status = 'completed') AS completed
FROM checklist_result c
JOIN work_order w ON w.id = c.work_order_id
WHERE c.organization_id = :org AND w.created_at >= :from
GROUP BY c.template_name
ORDER BY work_orders DESC;

\echo '--- 8. Adoption by week: how many different people did something (an audit record) and how many work orders were created'
SELECT date_trunc('week', created_at)::date AS week,
       count(DISTINCT actor_user_id) AS active_people,
       count(*) FILTER (WHERE entity_type = 'work_order' AND action = 'create') AS work_orders_created,
       count(*) FILTER (WHERE entity_type = 'work_order' AND action = 'complete') AS work_orders_completed
FROM audit_log
WHERE organization_id = :org AND created_at >= :from
GROUP BY 1
ORDER BY 1;

\echo '--- 9. Who did how much (people are named by role, not by email)'
SELECT u.role, count(DISTINCT u.id) AS people, count(*) AS recorded_actions
FROM audit_log l
JOIN "user" u ON u.id = l.actor_user_id
WHERE l.organization_id = :org AND l.created_at >= :from
GROUP BY u.role
ORDER BY u.role;
