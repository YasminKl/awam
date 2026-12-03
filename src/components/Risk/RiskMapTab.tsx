import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type Map as MapLibreMap, type Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { BASE_MAPS } from "../Dashboard/ParcelMapCard";
import { riskMapService } from "../../Services/riskMapService";
import { subscribeParcelEvents } from "../../hooks/useParcelEvents";
import { getCentroid } from "../../utils/geo";
import type { GeoJsonGeometry } from "../../types/parcel";
import type { RiskHistoryDay, RiskItem, RiskLevel, RiskMap, RiskParcel } from "../../types/riskMap";

/** Couleurs des niveaux : remplissage sur la carte, fond et texte des pastilles */
const LEVEL_STYLE: Record<RiskLevel, { fill: string; bg: string; text: string }> = {
  bon: { fill: "#639922", bg: "#EAF3DE", text: "#27500A" },
  surveiller: { fill: "#EF9F27", bg: "#FAEEDA", text: "#633806" },
  risque: { fill: "#D85A30", bg: "#FAECE7", text: "#712B13" },
  danger: { fill: "#E24B4A", bg: "#FCEBEB", text: "#791F1F" },
  non_evalue: { fill: "#888780", bg: "#F1EFE8", text: "#444441" },
};
const ORDER: RiskLevel[] = ["bon", "surveiller", "risque", "danger", "non_evalue"];
const LABELS: Record<RiskLevel, string> = {
  bon: "Bon état", surveiller: "À surveiller", risque: "Risque", danger: "Danger", non_evalue: "Non évalué",
};
/** Ce que la carte colore : le niveau global, ou un seul indicateur */
const VIEWS = [
  { key: "global", label: "Global" },
  { key: "water", label: "Eau" },
  { key: "vegetation", label: "Végétation" },
  { key: "crops", label: "Cultures" },
  { key: "climate", label: "Climat" },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];
const ICONS: Record<string, string> = { water: "💧", vegetation: "🌿", crops: "🌱", crop: "🌱", climate: "🌤️", diseases: "🐛" };
/** Rang de gravité, pour choisir la parcelle affichée à l'arrivée */
const RANK: Record<RiskLevel, number> = { danger: 4, risque: 3, surveiller: 2, bon: 1, non_evalue: 0 };

const shortDay = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : "";

/** Pastille du niveau : taille fixe, jamais étirée ni coupée, même à côté d'un long texte */
const Badge = ({ level }: { level: RiskLevel }) => (
  <span
    style={{
      display: "inline-block", flexShrink: 0, alignSelf: "flex-start", whiteSpace: "nowrap",
      fontSize: 11.5, lineHeight: "18px", padding: "1px 10px", borderRadius: 999, fontWeight: 600,
      background: LEVEL_STYLE[level].bg, color: LEVEL_STYLE[level].text,
    }}
  >
    {LABELS[level]}
  </span>
);

const card: React.CSSProperties = { border: "1px solid #e5e7eb", borderRadius: 12, background: "#fff" };

interface Props {
  farmId: number | null;
  /** Ouvre l'onglet Identification sur les alertes de la parcelle */
  onShowAlerts: (parcelId: number) => void;
}

/**
 * Onglet « Cartographie » de la page Facteurs de risque : le niveau de risque
 * de chaque parcelle sur la carte, son détail, et son évolution. La carte se
 * met à jour seule quand une nouvelle image, de nouveaux indices ou une
 * alerte arrivent pour une parcelle de la ferme.
 */
export default function RiskMapTab({ farmId, onShowAlerts }: Props) {
  const [data, setData] = useState<RiskMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewKey>("global");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [history, setHistory] = useState<RiskHistoryDay[] | null>(null);
  const container = useRef<HTMLDivElement | null>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const fitted = useRef<number | null>(null);
  /** Vrai dès que la carte a fini son premier chargement : on peut alors la colorer à tout moment */
  const [mapReady, setMapReady] = useState(false);

  const load = useCallback(() => {
    if (farmId == null) return;
    riskMapService
      .map(farmId)
      .then((d) => {
        setData(d);
        setError(null);
        // Parcelle affichée à l'arrivée : la plus grave
        setSelectedId((cur) =>
          cur != null && d.parcels.some((p) => p.parcel_id === cur)
            ? cur
            : [...d.parcels].sort((a, b) => RANK[b.level] - RANK[a.level])[0]?.parcel_id ?? null
        );
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Cartographie indisponible."));
  }, [farmId]);

  useEffect(() => {
    setData(null);
    setSelectedId(null);
    fitted.current = null;
    load();
  }, [load]);

  // Mise à jour en direct : nouvelle image, nouveaux indices ou alerte d'une parcelle de la ferme
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeParcelEvents((ev) => {
      if (!data?.parcels.some((p) => p.parcel_id === ev.parcel_id)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 1500);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [data, load]);

  const selected = useMemo(() => data?.parcels.find((p) => p.parcel_id === selectedId) ?? null, [data, selectedId]);

  useEffect(() => {
    if (selectedId == null) return;
    let alive = true;
    setHistory(null);
    riskMapService.history(selectedId).then((h) => alive && setHistory(h)).catch(() => alive && setHistory([]));
    return () => {
      alive = false;
    };
  }, [selectedId, data]);

  /** Niveau affiché pour une parcelle selon le choix « Global » ou un indicateur */
  const shownLevel = useCallback(
    (p: RiskParcel): RiskLevel =>
      view === "global" ? p.level : p.indicators.find((i) => i.key === view)?.level ?? "non_evalue",
    [view]
  );

  // Carte : créée une fois
  useEffect(() => {
    if (!container.current || map.current) return;
    const base = BASE_MAPS.satellite;
    const m = new maplibregl.Map({
      container: container.current,
      style: {
        version: 8,
        sources: { base: { type: "raster", tiles: [base.tiles], tileSize: 256, maxzoom: base.maxzoom, attribution: base.attribution } },
        layers: [{ id: "base", type: "raster", source: "base" }],
      },
      center: [9.15, 37.17],
      zoom: 13,
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.once("load", () => setMapReady(true));
    map.current = m;
    return () => {
      markers.current.forEach((mk) => mk.remove());
      m.remove();
      map.current = null;
    };
  }, []);

  // Parcelles colorées, contour épais pour la parcelle choisie, noms
  useEffect(() => {
    const m = map.current;
    // isStyleLoaded() répond « non » tant que des images du fond se chargent :
    // on se fie au premier chargement, retenu une fois pour toutes
    if (!m || !data || !mapReady) return;
    {
      const features = data.parcels
        .filter((p) => p.geometry)
        .map((p) => ({
          type: "Feature" as const,
          geometry: p.geometry as GeoJSON.Polygon,
          properties: { id: p.parcel_id, color: LEVEL_STYLE[shownLevel(p)].fill, selected: p.parcel_id === selectedId ? 1 : 0 },
        }));
      const collection = { type: "FeatureCollection" as const, features };
      const source = m.getSource("parcels") as maplibregl.GeoJSONSource | undefined;
      if (source) source.setData(collection);
      else {
        m.addSource("parcels", { type: "geojson", data: collection });
        m.addLayer({ id: "parcels-fill", type: "fill", source: "parcels", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.55 } });
        m.addLayer({
          id: "parcels-line", type: "line", source: "parcels",
          paint: { "line-color": "#ffffff", "line-width": ["case", ["==", ["get", "selected"], 1], 3.5, 1.5] },
        });
        m.on("click", "parcels-fill", (e) => {
          const id = e.features?.[0]?.properties?.id;
          if (id != null) setSelectedId(Number(id));
        });
        m.on("mouseenter", "parcels-fill", () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", "parcels-fill", () => (m.getCanvas().style.cursor = ""));
      }
      // Noms des parcelles, au centre de chacune
      markers.current.forEach((mk) => mk.remove());
      markers.current = data.parcels.flatMap((p) => {
        const c = getCentroid(p.geometry as unknown as GeoJsonGeometry);
        if (!c) return [];
        const el = document.createElement("div");
        el.textContent = p.name;
        el.style.cssText = "font:600 11px system-ui,sans-serif;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.8);pointer-events:none;white-space:nowrap";
        return [new maplibregl.Marker({ element: el }).setLngLat([c.lon, c.lat]).addTo(m)];
      });
      // Cadrage sur la ferme, une seule fois par ferme
      if (fitted.current !== data.farm_id && features.length) {
        const bounds = new maplibregl.LngLatBounds();
        features.forEach((f) => f.geometry.coordinates[0].forEach(([x, y]) => bounds.extend([x, y])));
        m.fitBounds(bounds, { padding: 40, duration: 0, maxZoom: 17 });
        fitted.current = data.farm_id;
      }
    }
  }, [data, selectedId, shownLevel, mapReady]);

  if (farmId == null) return <p style={{ fontSize: 13, color: "#6b7280" }}>Choisissez une ferme.</p>;
  if (error) return <p style={{ fontSize: 13, color: "#b91c1c" }}>{error}</p>;

  /** Lignes du détail : eau, végétation, puis chaque culture, climat, maladies */
  const rows: RiskItem[] = selected
    ? selected.indicators.flatMap((i) => (i.key === "crops" ? (selected.crops.length ? selected.crops : [i]) : [i]))
    : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Compteurs par niveau */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 8 }}>
        {ORDER.map((lvl) => (
          <div key={lvl} style={{ background: LEVEL_STYLE[lvl].bg, borderRadius: 8, padding: "8px 10px" }}>
            <div style={{ fontSize: 11.5, color: LEVEL_STYLE[lvl].text }}>{LABELS[lvl]}</div>
            <div style={{ fontSize: 20, fontWeight: 600, color: LEVEL_STYLE[lvl].text }}>{data ? data.counts[lvl] : "…"}</div>
          </div>
        ))}
      </div>

      {/* Ce que la carte colore */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <span style={{ fontSize: 12, color: "#6b7280", marginRight: 4 }}>Afficher</span>
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            style={{
              fontSize: 12.5, padding: "5px 12px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
              border: `1px solid ${view === v.key ? "#1b4332" : "#d1d5db"}`,
              background: view === v.key ? "#1b4332" : "#fff", color: view === v.key ? "#fff" : "#4b5563",
            }}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
        {/* Carte */}
        <div style={{ ...card, overflow: "hidden" }}>
          <div ref={container} style={{ height: 360 }} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "8px 12px", fontSize: 11.5, color: "#4b5563" }}>
            {ORDER.map((lvl) => (
              <span key={lvl}>
                <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: LEVEL_STYLE[lvl].fill, marginRight: 5 }} />
                {LABELS[lvl]}
              </span>
            ))}
          </div>
        </div>

        {/* Détail de la parcelle choisie */}
        <div style={{ ...card, padding: "12px 14px" }}>
          {!data ? (
            <p style={{ fontSize: 13, color: "#6b7280" }}>Chargement…</p>
          ) : !selected ? (
            <p style={{ fontSize: 13, color: "#6b7280" }}>Aucune parcelle dans cette ferme.</p>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <strong style={{ fontSize: 15, color: "#111827" }}>{selected.name}</strong>
                <Badge level={selected.level} />
              </div>
              <div style={{ fontSize: 11.5, color: "#9ca3af", margin: "2px 0 6px" }}>
                Cliquez sur une parcelle de la carte pour voir son détail
              </div>
              {rows.map((r) => (
                <div key={`${r.key}-${r.crop_id ?? ""}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, padding: "8px 0", borderTop: "1px solid #f0f1f0" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, color: "#111827" }}>
                      <span aria-hidden>{ICONS[r.key] ?? "•"}</span> {r.label}
                    </div>
                    <div style={{ fontSize: 11.5, color: "#6b7280" }}>
                      {r.detail}
                      {r.date ? ` · ${shortDay(r.date)}` : ""}
                    </div>
                  </div>
                  <Badge level={r.level} />
                </div>
              ))}
              <button
                type="button"
                onClick={() => onShowAlerts(selected.parcel_id)}
                style={{ marginTop: 8, background: "none", border: "none", padding: 0, color: "#185FA5", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}
              >
                Voir les alertes et leurs facteurs →
              </button>
            </>
          )}
        </div>
      </div>

      {/* Évolution du niveau */}
      {selected && (
        <div style={{ ...card, padding: "12px 14px" }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#111827", marginBottom: 8 }}>Évolution du niveau · {selected.name}</div>
          {history === null ? (
            <p style={{ fontSize: 12.5, color: "#6b7280", margin: 0 }}>Chargement…</p>
          ) : history.length < 2 ? (
            <p style={{ fontSize: 12.5, color: "#6b7280", margin: 0 }}>
              L'évolution se construit jour après jour : elle s'affichera à partir de demain.
            </p>
          ) : (
            <>
              <div style={{ display: "flex", gap: 2, alignItems: "flex-end", height: 48 }}>
                {history.map((h) => (
                  <div
                    key={h.day}
                    title={`${shortDay(h.day)} · ${h.level_label}`}
                    style={{ flex: 1, minWidth: 3, borderRadius: 2, background: LEVEL_STYLE[h.level].fill, height: `${h.level === "non_evalue" ? 20 : 25 * (RANK[h.level])}%` }}
                  />
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#9ca3af", marginTop: 4 }}>
                <span>{shortDay(history[0].day)}</span>
                <span>{shortDay(history[history.length - 1].day)}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}