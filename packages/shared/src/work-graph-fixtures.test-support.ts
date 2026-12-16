import type {
  NetworkGraphNode,
  NetworkGraphEdge,
  GeoMapLocation,
  GeoMapRoute,
  NetworkGraphPayload,
  GeoMapPayload,
  WorkGraphDocument
} from "../../contracts/src/work-graphs";
export const node = (id: string, pinned = false): NetworkGraphNode => ({
  id,
  label: id,
  origin: "agent",
  importance: 1,
  position: { x: 5, y: 9, pinned }
});
export const edge: NetworkGraphEdge = {
  id: "e",
  source: "A",
  target: "B",
  label: "friends",
  origin: "agent",
  polarity: "positive",
  strength: 2,
  directed: false
};
export const location = (id: string, pinned = false): GeoMapLocation => ({
  id,
  label: id,
  origin: "agent",
  importance: 1,
  x: 5,
  y: 9,
  pinned,
  category: "city",
  regionId: "r"
});
export const route: GeoMapRoute = {
  id: "route",
  source: "A",
  target: "B",
  label: "Canal",
  origin: "agent",
  routeType: "sea"
};
export function network(): NetworkGraphPayload {
  return {
    renderer: "network",
    layoutMode: "force_cluster",
    groups: [{ id: "g", label: "Cast", order: 0, colorToken: "accent" }],
    nodes: [node("A", true), node("B"), node("C")],
    edges: [edge]
  };
}
export function geo(): GeoMapPayload {
  return {
    renderer: "geo_map",
    mapStyle: "grid",
    canvasSize: { width: 1600, height: 1000 },
    regions: [
      {
        id: "r",
        label: "North",
        colorToken: "purple",
        polygon: [
          [200, 200],
          [800, 200],
          [800, 800],
          [200, 800]
        ],
        labelAnchor: { x: 500, y: 500 }
      }
    ],
    locations: [location("A", true), location("B"), location("C")],
    routes: [route]
  };
}
export function documentFor(
  payload: NetworkGraphPayload | GeoMapPayload
): WorkGraphDocument {
  const time = "2026-01-01T00:00:00.000Z";
  return {
    id: "graph_1",
    title: "Example",
    kind: payload.renderer === "network" ? "character_relation" : "world_map",
    schemaVersion: 1,
    payload,
    createdAt: time,
    updatedAt: time,
    sourceCursor: { lastUpdatedAt: time, documentHashes: {} },
    suppressedKeys: []
  };
}
