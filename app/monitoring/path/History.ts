import { Point } from "@/types/types"
import Path from "./Path";
import Vertex from "./Vertex";
import { EDIT_PATH } from "../MonEdit";

export enum PATH_OP {
  INSERT,
  MOVE,
  DELETE
}
interface HistoryElement {
  path: EDIT_PATH,
  operation: PATH_OP,
  vertexId: string,
  prevId?: string,
  nextId?: string,
  before?: Point,
  after?: Point
}

export default class History{
  elements: Array<HistoryElement> = [];

  addElement(element: HistoryElement){
    this.elements.push(element);
  }

  undo(paths: Map<EDIT_PATH, Path>): [EDIT_PATH, Path] | null {
    const element = this.elements.pop();
    if(!element){
      return null;
    }
    const path = paths.get(element.path);
    if(!path){
      return null;
    }

    if(element.operation == PATH_OP.INSERT){
      const vertex = path.vertices.get(element.vertexId);
      if(!vertex) return null;
      path.deleteVertex(vertex);
    }else if(element.operation == PATH_OP.MOVE){
      if(!element.before) return null;
      path.moveVertex(element.vertexId, element.before.x, element.before.y);
    }else if(element.operation == PATH_OP.DELETE){
      if(!element.before) return null;
      path.restoreVertex(new Vertex(element.before.x, element.before.y, element.vertexId), element.prevId, element.nextId);
    }
    return [element.path, path];
  }
}
