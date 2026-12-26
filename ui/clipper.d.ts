declare module 'clipper-lib' {
  type Path = {X:number;Y:number}[]
  class Clipper {
    static Area(path:Path):number
    static Orientation(path:Path):boolean
    AddPath(path:Path,type:number,closed:boolean):boolean
    Execute(type:number,result:Path[],subject:number,clip:number):boolean
  }
  const api:{Clipper:typeof Clipper;PolyType:{ptSubject:number};ClipType:{ctUnion:number};PolyFillType:{pftNonZero:number}}
  export default api
}
