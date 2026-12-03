import { useEffect, useRef, useState } from "react";
import maplibregl, { type Map as MapLibreMap, type Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import Dialog from "../Common/Dialog";
import { SECTION_TINT, dialogButton, dialogCard, dialogInput, dialogLabel, dialogSection } from "../Common/dialogStyles";
import { BASE_MAPS } from "../Dashboard/ParcelMapCard";
import { climateService } from "../../Services/climateService";
import { geocodeSearch, type GeocodingResult } from "../../utils/geocode";
import type { ClimateSite } from "../../types/climate";
import BusyLabel from "../Common/BusyLabel";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (site: ClimateSite) => void;
}

/** Vue de départ : la Tunisie entière (sud-ouest, nord-est) */
const TUNISIA: [[number, number], [number, number]] = [[7.5, 30.2], [11.6, 37.6]];
/** Même limite que la base pour le nom d'un lieu */
const MAX_NAME = 150;

/**
 * « Étudier un lieu » : le lieu se cherche dans OpenStreetMap, comme le lieu
 * d'une ferme, et se choisit dans la liste des propositions. Son nom et sa
 * position sont ceux du lieu choisi : ils correspondent toujours. La carte
 * montre le lieu choisi. Sa projection climatique est ensuite préparée en
 * arrière-plan.
 */
export default function ClimateSiteFormModal({ isOpen, onClose, onCreated }: Props) {
  const container = useRef<HTMLDivElement | null>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodingResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  /** Lieu choisi dans la liste ; null tant qu'aucun n'est choisi */
  const [picked, setPicked] = useState<GeocodingResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Remise à zéro à chaque ouverture
  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setResults([]);
    setShowResults(false);
    setPicked(null);
    setError(null);
  }, [isOpen]);

  // Petite carte : créée à l'ouverture, détruite à la fermeture
  useEffect(() => {
    if (!isOpen || !container.current) return;
    const base = BASE_MAPS.satellite;
    const m = new maplibregl.Map({
      container: container.current,
      style: {
        version: 8,
        sources: { base: { type: "raster", tiles: [base.tiles], tileSize: 256, maxzoom: base.maxzoom, attribution: base.attribution } },
        layers: [{ id: "base", type: "raster", source: "base" }],
      },
      bounds: TUNISIA,
    });
    // La fenêtre finit de s'ouvrir après la création de la carte : on la
    // recale sur sa taille définitive, puis sur la Tunisie entière
    const fit = () => {
      m.resize();
      m.fitBounds(TUNISIA, { padding: 10, duration: 0 });
    };
    m.once("load", fit);
    const timer = window.setTimeout(fit, 250);
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.current = m;
    return () => {
      window.clearTimeout(timer);
      marker.current?.remove();
      marker.current = null;
      m.remove();
      map.current = null;
    };
  }, [isOpen]);

  // Le repère montre le lieu choisi
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!picked) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) marker.current = new maplibregl.Marker({ color: "#1b4332" }).setLngLat([picked.lon, picked.lat]).addTo(m);
    else marker.current.setLngLat([picked.lon, picked.lat]);
    m.easeTo({ center: [picked.lon, picked.lat], zoom: Math.max(m.getZoom(), 9), duration: 500 });
  }, [picked]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    setPicked(null); // le texte change : un lieu doit être choisi de nouveau
    setError(null);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!value.trim()) {
      setResults([]);
      setShowResults(false);
      return;
    }
    searchDebounceRef.current = setTimeout(async () => {
      try {
        setResults(await geocodeSearch(value));
        setShowResults(true);
      } catch (err) {
        console.error(err);
      }
    }, 400);
  };

  const handleSelect = (result: GeocodingResult) => {
    setQuery(result.label);
    setPicked(result);
    setShowResults(false);
    setError(null);
  };

  const save = async () => {
    if (!picked) return setError(query.trim() ? "Choisissez le lieu dans la liste des propositions." : "Cherchez un lieu, puis choisissez-le dans la liste.");
    setSaving(true);
    setError(null);
    try {
      const site = await climateService.createSite({
        name: picked.label.slice(0, MAX_NAME),
        latitude: Number(picked.lat.toFixed(4)),
        longitude: Number(picked.lon.toFixed(4)),
      });
      onCreated(site);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Étudier un lieu"
      subtitle="Son climat 2020-2040 sera préparé en arrière-plan"
      width={520}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} style={dialogButton.secondary}>
            Annuler
          </button>
          <button type="button" onClick={save} disabled={saving} style={dialogButton.primary}>
            <BusyLabel busy={saving} text="Enregistrement…">{"Étudier ce lieu"}</BusyLabel>
          </button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label style={dialogLabel}>
          Lieu *
          <input
            autoFocus
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onFocus={() => results.length > 0 && !picked && setShowResults(true)}
            disabled={saving}
            autoComplete="off"
            placeholder="Ex. Makthar, Siliana"
            style={dialogInput}
          />
          {showResults && results.length > 0 && (
            <div style={{ marginTop: 4, background: "#ffffff", borderRadius: 8, boxShadow: "0 2px 10px rgba(0,0,0,0.18)", overflow: "hidden" }}>
              {results.map((r, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleSelect(r)}
                  style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 11px", border: "none", background: "none", cursor: "pointer", fontSize: 12, color: "#374151", fontWeight: 400 }}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
          {showResults && results.length === 0 && (
            <span style={{ display: "block", fontSize: 11.5, color: "#b91c1c", marginTop: 4 }}>
              Aucun lieu trouvé : vérifiez l'orthographe.
            </span>
          )}
          <span style={{ display: "block", fontSize: 11.5, color: "#6b7280", marginTop: 4 }}>
            Tapez le lieu, puis choisissez-le dans la liste (recherche OpenStreetMap).
          </span>
        </label>

        <div style={dialogCard(SECTION_TINT.blue)}>
          <div style={dialogSection("#185FA5")}><span aria-hidden>📍</span> Position</div>
          <div
            ref={container}
            style={{ height: 230, borderRadius: 8, overflow: "hidden", border: "1px solid #d1d5db" }}
          />
          <div style={{ fontSize: 11.5, color: "#6b7280", marginTop: 6 }}>
            {picked
              ? `Lieu choisi : ${picked.lat.toFixed(4)}, ${picked.lon.toFixed(4)}`
              : "Le lieu choisi apparaîtra sur la carte."}
          </div>
        </div>

        {error && <p style={{ color: "#b91c1c", fontSize: 12.5, margin: 0 }}>{error}</p>}
      </div>
    </Dialog>
  );
}