import { useCallback, useEffect, useState } from "react";
import { cropService } from "../../Services/cropService";
import { useConfirm } from "../../hooks/useConfirm";
import { useToast } from "../../hooks/useToast";
import type { Crop, HarvestEntry, YieldEstimate, YieldPeriod } from "../../types/crop";

const sectionTitle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "#6b7280",
  textTransform: "uppercase",
  letterSpacing: 0.5,
  margin: "16px 0 6px",
};

const COMPARISON = {
  under: { label: "Sous-production", bg: "#FCEBEB", text: "#991B1B" },
  within: { label: "Conforme", bg: "#EAF3DE", text: "#27500A" },
  above: { label: "Au-dessus", bg: "#E6F1FB", text: "#0C447C" },
} as const;

const kg = (v: number | null) =>
  v == null ? "—" : `${v.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} kg`;
const num = (v: number | null) => (v == null ? "—" : v.toLocaleString("fr-FR", { maximumFractionDigits: 1 }));
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("fr-FR");

/** « 8 mois », « 1 an », « 4 ans » */
const formatAge = (years: number | null): string => {
  if (years == null) return "—";
  if (years < 1) {
    const months = Math.max(Math.round(years * 12), 0);
    return months <= 1 ? "moins d'un mois" : `${months} mois`;
  }
  const n = Math.floor(years);
  return n === 1 ? "1 an" : `${n} ans`;
};

function Badge({ p }: { p: YieldPeriod }) {
  if (!p.comparison) return <span style={{ color: "#9ca3af", fontSize: 12 }}>—</span>;
  const s = COMPARISON[p.comparison];
  const gap =
    p.comparison === "within" || p.gap_pct == null
      ? ""
      : ` ${p.gap_pct > 0 ? "+" : ""}${num(p.gap_pct)} %`;
  return (
    <span
      style={{
        display: "inline-block", whiteSpace: "nowrap", flexShrink: 0, fontSize: 11.5, lineHeight: "18px",
        padding: "1px 10px", borderRadius: 999, fontWeight: 600, background: s.bg, color: s.text,
      }}
    >
      {s.label}
      {gap}
    </span>
  );
}

/** Barre : plage attendue (bande verte) et réel (trait). */
function RangeBar({ p }: { p: YieldPeriod }) {
  const low = p.expected_min_kg ?? 0;
  const high = p.expected_max_kg ?? 0;
  const actual = p.actual_kg;
  const max = Math.max(high, actual ?? 0) * 1.15 || 1;
  const pct = (v: number) => `${(v / max) * 100}%`;
  return (
    <div style={{ position: "relative", height: 14, background: "#f3f4f6", borderRadius: 7, margin: "8px 0 4px" }}>
      <div
        style={{
          position: "absolute", left: pct(low), width: `calc(${pct(high)} - ${pct(low)})`,
          top: 0, bottom: 0, background: "#C0DD97", borderRadius: 7,
        }}
        title={`Attendu : ${kg(low)} – ${kg(high)}`}
      />
      {actual != null && (
        <div
          style={{
            position: "absolute", left: pct(actual), top: -3, bottom: -3, width: 3, marginLeft: -1.5,
            background: p.comparison === "under" ? "#b91c1c" : "#1b4332", borderRadius: 2,
          }}
          title={`Réel : ${kg(actual)}`}
        />
      )}
    </div>
  );
}

function CurrentPeriod({ p, annual }: { p: YieldPeriod; annual: boolean }) {
  const title = annual ? "Cycle de la culture" : `Production ${p.year ?? ""}`;
  if (p.status !== "estimated") {
    return (
      <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{title}</div>
        <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "#6b7280", fontStyle: "italic" }}>
          Pas d'estimation : {p.message}
        </p>
        {p.actual_kg != null && (
          <p style={{ margin: "6px 0 0", fontSize: 13 }}>
            Réel : <strong>{kg(p.actual_kg)}</strong>
          </p>
        )}
      </div>
    );
  }
  return (
    <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{title}</div>
        <Badge p={p} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 16px", marginTop: 8, fontSize: 13 }}>
        <span style={{ color: "#6b7280" }}>Production attendue</span>
        <span style={{ textAlign: "right", fontWeight: 600 }}>
          {kg(p.expected_min_kg)} – {kg(p.expected_max_kg)}
        </span>
        <span style={{ color: "#6b7280" }}>Production réelle</span>
        <span style={{ textAlign: "right", fontWeight: 600 }}>
          {p.harvest_count ? `${kg(p.actual_kg)} (${p.harvest_count} récolte${p.harvest_count > 1 ? "s" : ""})` : "—"}
        </span>
        {p.comparison && p.comparison !== "within" && (
          <>
            <span style={{ color: "#6b7280" }}>Écart</span>
            <span style={{ textAlign: "right", fontWeight: 600 }}>
              {p.gap_kg != null && p.gap_kg > 0 ? "+" : ""}
              {kg(p.gap_kg)}
            </span>
          </>
        )}
      </div>
      <RangeBar p={p} />
      <p style={{ margin: "6px 0 0", fontSize: 11.5, color: "#6b7280", lineHeight: 1.45 }}>
        {num(p.ref_low)}–{num(p.ref_high)} {p.unit_label} × {p.basis} · {p.band_label} (âge {formatAge(p.age_years)})
        <br />
        Source : {p.source}
        {!p.harvest_count && <><br />{p.message}</>}
      </p>
    </div>
  );
}

/**
 * Onglet Production : production attendue d'après le référentiel (âge de
 * la plantation × surface ou nombre d'arbres), production réelle et écart.
 * Pour une pérenne : une ligne par année et l'historique des récoltes.
 * Tous les calculs viennent du back (GET /api/crops/{id}/yield-estimate).
 */
export default function YieldTab({ crop }: { crop: Crop }) {
  const [data, setData] = useState<YieldEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();
  const { showToast } = useToast();

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await cropService.yieldEstimate(crop.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Estimation indisponible.");
    }
  }, [crop.id]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const removeHarvest = async (h: HarvestEntry) => {
    const ok = await confirm({
      title: "Supprimer cette récolte ?",
      message: `Récolte du ${fmtDate(h.harvested_on)} : ${kg(h.kg)}. Elle sera retirée de l'historique.`,
    });
    if (!ok) return;
    try {
      await cropService.remove(h.crop_id);
      showToast("success", "Récolte supprimée.");
      await load();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : "Suppression impossible.");
    }
  };

  if (error) return <p style={{ fontSize: 13, color: "#b91c1c" }}>{error}</p>;
  if (!data) return <p style={{ fontSize: 13, color: "#6b7280" }}>Chargement de la production…</p>;

  const annual = Boolean(crop.is_annual);
  const past = data.history.filter((p) => p.year !== data.current?.year);

  return (
    <div style={{ fontFamily: "system-ui, sans-serif" }}>
      {data.current ? (
        <CurrentPeriod p={data.current} annual={annual} />
      ) : (
        <p style={{ fontSize: 13, color: "#6b7280" }}>Aucune production à estimer.</p>
      )}

      {!annual && past.length > 0 && (
        <>
          <div style={sectionTitle}>Années précédentes</div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ color: "#6b7280", textAlign: "left" }}>
                <th style={{ fontWeight: 500, padding: "4px 0" }}>Année</th>
                <th style={{ fontWeight: 500 }}>Attendu</th>
                <th style={{ fontWeight: 500 }}>Réel</th>
                <th style={{ fontWeight: 500, textAlign: "right" }}>Écart</th>
              </tr>
            </thead>
            <tbody>
              {past.map((p) => (
                <tr key={p.year ?? 0} style={{ borderTop: "1px solid #f1f5f9" }}>
                  <td style={{ padding: "5px 0" }}>{p.year}</td>
                  <td>
                    {p.status === "estimated" ? (
                      `${kg(p.expected_min_kg)} – ${kg(p.expected_max_kg)}`
                    ) : (
                      <span style={{ color: "#9ca3af", fontStyle: "italic" }} title={p.message ?? ""}>
                        non évalué
                      </span>
                    )}
                  </td>
                  <td>{kg(p.actual_kg)}</td>
                  <td style={{ textAlign: "right" }}>
                    <Badge p={p} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {!annual && (
        <>
          <div style={sectionTitle}>Historique des récoltes</div>
          {data.harvests.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "#6b7280", margin: 0 }}>
              Aucune récolte enregistrée. Pour en ajouter une : « Modifier », statut « Récoltée », date et quantité.
            </p>
          ) : (
            [...data.harvests].reverse().map((h) => (
              <div
                key={`${h.crop_id}-${h.harvested_on}`}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, padding: "4px 0", borderTop: "1px solid #f1f5f9" }}
              >
                <span>{fmtDate(h.harvested_on)}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <strong>{kg(h.kg)}</strong>
                  {h.crop_id !== crop.id && (
                    <button
                      type="button"
                      onClick={() => removeHarvest(h)}
                      title="Supprimer cette récolte"
                      style={{
                        padding: "2px 7px", borderRadius: 6, border: "1px solid #fecaca",
                        background: "#ffffff", color: "#b42318", fontSize: 11, cursor: "pointer",
                      }}
                    >
                      🗑
                    </button>
                  )}
                </span>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}