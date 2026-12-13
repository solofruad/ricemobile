import { Point } from "@/types/types";
import Edge from "./Edge";
import Vertex from "./Vertex";

export enum VERTEX_OPERATION {
  VERTEX_ADDED,
  ANOTHER_VERTEX_TOO_NEAR,
  POINT_TOO_FAR_OF_PATH, //point to far of the path

  VERTEX_DELETED,
  NO_VERTEX_NEAR_GIVEN_POINT,
  NOT_ENOUGH_VERTEXES,
  NO_AB_VERTEXES_FOUND
}

const DISTANCE_FOR_VERTEX_SELECT = 32;
const DISTANCE_FOR_VERTEX_ADD = 32;

// Un polígono cerrado necesita al menos 3 vértices (el backend lo exige);
// una ruta abierta, al menos 2.
const MIN_VERTEXES_CLOSED = 3;
const MIN_VERTEXES_OPEN = 2;

type PathPoint = Point | { x: number; y: number; id: string };

export default class Path {
  vertices: Map<string,Vertex> = new Map();
  /**
   * [inicio, fin] del recorrido. En una ruta cerrada sólo importa el inicio
   * (desde donde se genera la lista ordenada de vértices).
   */
  endVertexes: Array<Vertex> = [];
  edges: Array<Edge> = [];
  closed: boolean;

  lastEdgesEdited: Array<string | undefined> = []; //[anterior, siguiente] del vértice agregado o eliminado
  lastVertexAdded:Vertex|null = null;
  lastVertexDeleted: Vertex|null = null;

  constructor(points: Array<PathPoint> = [], closed: boolean = true){
    this.closed = closed;
    this.instanceBasePolygon(points);
  }

  private instanceBasePolygon(points: Array<PathPoint> = []) {
    const vertexes = points.map((v): Vertex => new Vertex(v.x, v.y, ('id' in v ? v.id : undefined)));
    vertexes.forEach(vertex => this.vertices.set(vertex.id, vertex));

    const edgeCount = vertexes.length < 2 ? 0 : (this.closed ? vertexes.length : vertexes.length - 1);
    for (let index = 0; index < edgeCount; index++) {
      const vertexA = vertexes[index];
      const vertexB = vertexes[(index + 1) % vertexes.length];
      this.edges.push(new Edge(vertexA, vertexB));
    }

    this.endVertexes = vertexes.length ? [vertexes[0], vertexes[vertexes.length - 1]] : [];
  }

  /** El vértice más cercano al punto dentro del radio de selección, con su distancia. */
  getNearestVertexWithDistance(point: Point): { vertex: Vertex; distance: number } | null {
    let res: { vertex: Vertex; distance: number } | null = null;
    for (const vertex of this.vertices.values()) {
      const distance = Math.sqrt( ( (vertex.x - point.x) **2) + ( (vertex.y - point.y) **2) );
      if (distance < DISTANCE_FOR_VERTEX_SELECT && (!res || distance < res.distance)) {
        res = { vertex, distance };
      }
    }
    return res;
  }

  getNearestVertexToGivenPoint(point: Point): Vertex | null {
    return this.getNearestVertexWithDistance(point)?.vertex ?? null;
  }

  /** La arista más cercana al punto dentro del radio para agregar vértices. */
  private getNearestEdge(point: Point): { edge: Edge; distance: number } | null {
    let res: { edge: Edge; distance: number } | null = null;
    for (const edge of this.edges) {
      const distance = edge.distanceToPoint(point);
      if (distance !== null && distance < DISTANCE_FOR_VERTEX_ADD && (!res || distance < res.distance)) {
        res = { edge, distance };
      }
    }
    return res;
  }

  /** Distancia a la arista donde se insertaría un vértice en ese punto, o null si no se puede. */
  getNearestEdgeDistance(point: Point): number | null {
    if (this.getNearestVertexToGivenPoint(point)) return null;
    return this.getNearestEdge(point)?.distance ?? null;
  }

  private insertVertexInEdge(edge: Edge, vertex: Vertex) {
    this.lastEdgesEdited = [edge.vertices.A.id, edge.vertices.B.id];
    this.lastVertexAdded = vertex;
    //agregar un vértice entre dos vértices conectados crea una arista nueva
    this.vertices.set(vertex.id, vertex);
    this.edges.push(edge.addVertex(vertex));
  }

  /**
   * Intenta agregar un vértice en la arista más cercana al punto.
   * @param point
   * @returns VERTEX_OPERATION
   */
  addVertexInPoint (point:Point) {
    this.lastEdgesEdited = [];
    this.lastVertexAdded = null;
    //si hay un vértice cerca, probablemente el usuario quería seleccionarlo
    if(this.getNearestVertexToGivenPoint(point)){
      return VERTEX_OPERATION.ANOTHER_VERTEX_TOO_NEAR;
    }

    const nearest = this.getNearestEdge(point);
    if (!nearest) {
      return VERTEX_OPERATION.POINT_TOO_FAR_OF_PATH;
    }

    this.insertVertexInEdge(nearest.edge, new Vertex(point.x, point.y));
    return VERTEX_OPERATION.VERTEX_ADDED;
  }

  /**
   * Quita las aristas que llegan y salen del vértice y, si tenía vecinos a
   * ambos lados, los une con una arista nueva. En una ruta abierta los
   * extremos sólo tienen una arista: se quita y el vecino pasa a ser el extremo.
   * @param vertexToDelete
   */
  deleteVertex(vertexToDelete: Vertex){
    this.lastVertexDeleted = null;
    this.lastEdgesEdited = [];
    const minVertexes = this.closed ? MIN_VERTEXES_CLOSED : MIN_VERTEXES_OPEN;
    if(this.vertices.size <= minVertexes){
      return VERTEX_OPERATION.NOT_ENOUGH_VERTEXES;
    }

    const incomingEdge = this.edges.find(edge => edge.vertices.B.equalsTo(vertexToDelete));
    const outgoingEdge = this.edges.find(edge => edge.vertices.A.equalsTo(vertexToDelete));
    if ((!incomingEdge && !outgoingEdge) || (this.closed && (!incomingEdge || !outgoingEdge))) {
      return VERTEX_OPERATION.NO_VERTEX_NEAR_GIVEN_POINT;
    }

    const previousVertex = incomingEdge?.vertices.A;
    const nextVertex = outgoingEdge?.vertices.B;

    this.edges = this.edges.filter(edge => edge !== incomingEdge && edge !== outgoingEdge);
    this.vertices.delete(vertexToDelete.id);
    this.lastVertexDeleted = vertexToDelete;
    this.lastEdgesEdited = [previousVertex?.id, nextVertex?.id];

    if (previousVertex && nextVertex) {
      this.edges.push(new Edge(previousVertex, nextVertex));
    }

    if (this.endVertexes[0]?.equalsTo(vertexToDelete) && nextVertex) {
      this.endVertexes[0] = nextVertex;
    }
    if (this.endVertexes[1]?.equalsTo(vertexToDelete) && previousVertex) {
      this.endVertexes[1] = previousVertex;
    }

    return VERTEX_OPERATION.VERTEX_DELETED;
  }

  /**
   * Vuelve a poner un vértice borrado (deshacer). Con ambos vecinos parte la
   * arista que los une; con un solo vecino el vértice vuelve a ser el extremo
   * de la ruta abierta (inicio si sólo tiene siguiente, fin si sólo anterior).
   */
  restoreVertex(vertex: Vertex, prevId?: string, nextId?: string){ //*HISTORY SPECIFIC
    this.lastEdgesEdited = [prevId, nextId];
    this.lastVertexAdded = vertex;

    if (prevId && nextId) {
      const edge = this.edges.find(e => e.vertices.A.id === prevId && e.vertices.B.id === nextId);
      if (!edge) return VERTEX_OPERATION.NO_AB_VERTEXES_FOUND;
      this.insertVertexInEdge(edge, vertex);
      return VERTEX_OPERATION.VERTEX_ADDED;
    }

    if (nextId) {
      const nextVertex = this.vertices.get(nextId);
      if (!nextVertex) return VERTEX_OPERATION.NO_AB_VERTEXES_FOUND;
      this.vertices.set(vertex.id, vertex);
      this.edges.push(new Edge(vertex, nextVertex));
      if (this.endVertexes[0]?.equalsTo(nextVertex)) this.endVertexes[0] = vertex;
      return VERTEX_OPERATION.VERTEX_ADDED;
    }

    if (prevId) {
      const previousVertex = this.vertices.get(prevId);
      if (!previousVertex) return VERTEX_OPERATION.NO_AB_VERTEXES_FOUND;
      this.vertices.set(vertex.id, vertex);
      this.edges.push(new Edge(previousVertex, vertex));
      if (this.endVertexes[1]?.equalsTo(previousVertex)) this.endVertexes[1] = vertex;
      return VERTEX_OPERATION.VERTEX_ADDED;
    }

    return VERTEX_OPERATION.NO_AB_VERTEXES_FOUND;
  }

  moveVertex(vertexToMove:string, newX: number, newY: number){ //*HISTORY SPECIFIC
    const vertex = this.vertices.get(vertexToMove);
    if(vertex){
      vertex.x = newX;
      vertex.y = newY;
    }
  }

  /**
   * Recorre las aristas desde el inicio y devuelve los vértices en orden,
   * listos para el shared value. En una ruta cerrada se detiene al volver al
   * inicio; en una abierta, cuando el vértice no tiene siguiente.
   */
  generateLinkedList(){
    const start = this.endVertexes[0];
    if (!start || this.vertices.size === 0) return [];

    const linkedList: Array<Vertex> = [];
    let currentVertex = start;
    do {
      linkedList.push(currentVertex);
      const nextVertex = this.edges.find(edge => edge.vertices.A.equalsTo(currentVertex))?.vertices.B;
      if(!nextVertex){
        break;
      }
      currentVertex = nextVertex;
    } while (!currentVertex.equalsTo(start) && linkedList.length < this.vertices.size);

    return linkedList.map(vertex => ({
      x: vertex.x,
      y: vertex.y,
      id: vertex.id
    }));
  }

  clone(): Path {
    const newPath = new Path([], this.closed);

    this.vertices.forEach((v) => {
      newPath.vertices.set(v.id, new Vertex(v.x, v.y, v.id));
    });

    this.edges.forEach(edge => {
      const vA = newPath.vertices.get(edge.vertices.A.id)!;
      const vB = newPath.vertices.get(edge.vertices.B.id)!;
      newPath.edges.push(new Edge(vA, vB));
    });

    newPath.endVertexes = this.endVertexes.map(v => newPath.vertices.get(v.id)!).filter(Boolean);

    return newPath;
  }

  printVertexConections(){ //Enlazado esperado
    console.warn("-------");
    this.edges.forEach(edge => {
      console.log(`vertex ${edge.vertices.A.id} --------> ${edge.vertices.B.id}`);
    });
    console.warn("-------");
  }

  static isPointInsidePolygon (pointsList: Point[], point: Point): boolean {
    let inside = false;
    const { x, y } = point;

    for (let i = 0, j = pointsList.length - 1; i < pointsList.length; j = i++) {
      const xi = pointsList[i].x, yi = pointsList[i].y;
      const xj = pointsList[j].x, yj = pointsList[j].y;

      const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }

    return inside;
  }

  static isOnePathInsideAnother (outerPath: Point[], innerPath: Point[]) {
    for (const vertex of innerPath) {
      if (!Path.isPointInsidePolygon(outerPath, vertex)) return false;
    }
    return true;
  }
}
