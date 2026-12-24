import "server-only";
import { readConfig } from "./config";
import { db } from "./db";
import { sendMail } from "./mail";
import { pushToRestaurant } from "./push";
import { isOpenAt } from "./slots";
import { addDays } from "./time";

/**
 * Surveillance pendant le service : prévient par e-mail quand quelque chose ne fonctionne plus
 * (poste d'impression muet, e-mails ou tickets bloqués, commande jamais acceptée), puis quand c'est rétabli.
 * Appelée toutes les 10 min par une tâche externe (GitHub Actions) et par la tâche planifiée de la nuit.
 * Une alerte qui dure est rappelée toutes les heures, pas à chaque passage.
 */

const REMIND_MINUTES = 60;
const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Problem { key: string; title: string; detail: string }

async function recipients(restaurant: { alertEmails: string[]; email: string }): Promise<string[]> {
  const extra = (await readConfig()).alerts.emails;
  const base = restaurant.alertEmails.length ? restaurant.alertEmails : restaurant.email ? [restaurant.email] : [];
  return [...new Set([...extra, ...base].map((e) => e.toLowerCase()))];
}

function mail(brand: string, title: string, items: string[], ok: boolean) {
  const color = ok ? "#15803d" : "#b91c1c";
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#f3ebdf;font-family:Arial,Helvetica,sans-serif;color:#1f1a17">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden">
<tr><td style="background:${color};color:#fff;padding:16px 24px;font-size:18px;font-weight:bold">${esc(title)}</td></tr>
<tr><td style="padding:20px 24px;font-size:15px;line-height:1.5">${items.map((i) => `<p style="margin:0 0 12px">${esc(i)}</p>`).join("")}
<p style="margin:20px 0 0"><a href="${appUrl()}/admin" style="color:#1f1a17;font-weight:bold">Ouvrir le back-office</a></p>
<p style="margin:16px 0 0;color:#6b6460;font-size:12px">Alerte automatique ${esc(brand)}. Réglages : Configuration → Alertes.</p></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: title, html, text: `${title}\n\n${items.join("\n\n")}\n\n${appUrl()}/admin` };
}

export async function runWatch(now = new Date()): Promise<{ problems: number }> {
  const config = await readConfig();
  if (!config.alerts.enabled) return { problems: 0 };
  const restaurants = await db.restaurant.findMany({
    where: { archivedAt: null },
    select: {
      id: true, name: true, timezone: true, alertEmails: true, email: true,
      openingHours: true,
      specialHours: { where: { date: { gte: addDays(now.toISOString().slice(0, 10), -1) } } },
      closures: { where: { endDate: { gte: now.toISOString().slice(0, 10) } } },
      printers: { where: { active: true, method: { in: ["LOCAL_AGENT", "STAR_CLOUDPRNT", "EPSON_SDP"] }, lastSeenAt: { not: null } }, select: { id: true, name: true, lastSeenAt: true } },
    },
  });
  let total = 0;
  for (const r of restaurants) {
    const open = isOpenAt(now, r.openingHours, r.closures, r.timezone, r.specialHours);
    const problems: Problem[] = [];
    const min = config.alerts.printerMinutes;

    if (open) {
      for (const p of r.printers) {
        if (p.lastSeenAt! < new Date(now.getTime() - min * 60_000)) {
          const since = p.lastSeenAt!.toLocaleTimeString("fr-FR", { timeZone: r.timezone, hour: "2-digit", minute: "2-digit" });
          problems.push({ key: `printer:${p.id}`, title: `Imprimante « ${p.name} » hors ligne`, detail: `Le poste d'impression « ${p.name} » ne répond plus depuis ${since}. Les nouveaux tickets ne sortent pas : vérifiez que l'ordinateur du restaurant est allumé et connecté à Internet, ou imprimez depuis le back-office (Commandes en cours → Imprimer).` });
        }
      }
      if (!config.orders.autoAccept) {
        const waiting = await db.order.count({ where: { restaurantId: r.id, status: "NEW", placedAt: { lt: new Date(now.getTime() - config.alerts.newOrderMinutes * 60_000) } } });
        if (waiting) problems.push({ key: `new:${r.id}`, title: `${waiting} commande(s) en attente d'acceptation`, detail: `${waiting} commande(s) attendent depuis plus de ${config.alerts.newOrderMinutes} min sans être acceptées. L'écran « Commandes en cours » est peut-être fermé.` });
      }
    }
    const failing = await db.outboxJob.count({ where: { doneAt: null, attempts: { gte: 3 }, createdAt: { gt: new Date(now.getTime() - 24 * 3600_000) } } });
    if (failing) problems.push({ key: `jobs:${r.id}`, title: `${failing} envoi(s) en échec`, detail: `${failing} e-mail(s) ou ticket(s) n'ont pas pu être envoyés malgré plusieurs essais (dernières 24 h). Le service d'e-mail ou d'impression a peut-être un problème.` });

    total += problems.length;
    const to = await recipients(r);

    // État des alertes déjà envoyées (minute d'envoi, 0 = rien en cours).
    const prefix = `alert:${r.id}:`;
    const states = await db.counter.findMany({ where: { key: { startsWith: prefix } } });
    const nowMin = Math.floor(now.getTime() / 60_000);
    const due = problems.filter((p) => {
      const s = states.find((x) => x.key === prefix + p.key);
      return !s || !s.value || nowMin - s.value >= REMIND_MINUTES;
    });
    const solved = states.filter((s) => s.value > 0 && !problems.some((p) => prefix + p.key === s.key));

    if (due.length) {
      if (to.length) await sendMail({ to, ...mail(r.name, `⚠ ${r.name} : ${due.map((p) => p.title).join(" · ")}`, due.map((p) => p.detail), false) });
      await pushToRestaurant(r.id, "alerts", { channel: "alerts", title: `⚠ ${due.map((p) => p.title).join(" · ")}`, body: due[0]!.detail, data: { restaurantId: r.id } }).catch(() => 0);
      for (const p of due) await db.counter.upsert({ where: { key: prefix + p.key }, create: { key: prefix + p.key, value: nowMin }, update: { value: nowMin } });
    }
    if (solved.length) {
      await pushToRestaurant(r.id, "alerts", { channel: "alerts", title: `✓ ${r.name} : problème résolu`, body: "Tout fonctionne de nouveau normalement.", data: { restaurantId: r.id } }).catch(() => 0);
      if (to.length) await sendMail({ to, ...mail(r.name, `✓ ${r.name} : problème résolu`, ["Tout fonctionne de nouveau normalement (imprimante, commandes et envois)."], true) });
      await db.counter.updateMany({ where: { key: { in: solved.map((s) => s.key) } }, data: { value: 0 } });
    }
  }
  return { problems: total };
}
