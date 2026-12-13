import { Point } from "@/types/types";
import Vertex from "./Vertex";

export default class Edge {
  vertices: {A:Vertex, B:Vertex}

  constructor(vertexA: Vertex, vertexB: Vertex){
    this.vertices = {A: vertexA, B: vertexB};
  }

  /**
   * Distancia perpendicular del punto al segmento A-B.
   * Devuelve null si la proyección del punto cae fuera del segmento
   * (el punto no está "entre" A y B).
   */
  distanceToPoint(point: Point): number | null {
    const { A, B } = this.vertices;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return null;

    const t = ((point.x - A.x) * dx + (point.y - A.y) * dy) / lengthSquared;
    if (t < 0 || t > 1) return null;

    const projX = A.x + t * dx;
    const projY = A.y + t * dy;
    return Math.sqrt((point.x - projX) ** 2 + (point.y - projY) ** 2);
  }

  addVertex(newVertex: Vertex){
    const newEdge = new Edge(newVertex,this.vertices.B);
    this.vertices.B = newVertex;
    return newEdge;
  }

  ifHaveThisVertexGimmeTheOther(vertexToSearch: Vertex){
    if(vertexToSearch.equalsTo(this.vertices.A)){
      return this.vertices.B;
    }
    if(vertexToSearch.equalsTo(this.vertices.B)){
      return this.vertices.A;
    }
    return null;
  }
}
