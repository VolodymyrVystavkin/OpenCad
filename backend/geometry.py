"""Build exact Open CASCADE solids, then tessellate only for display and STL."""

from io import BytesIO
from math import pi
from pathlib import Path
from tempfile import TemporaryDirectory

from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepBuilderAPI import (
    BRepBuilderAPI_MakeEdge,
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakePolygon,
    BRepBuilderAPI_MakeWire,
)
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.BRepLib import BRepLib, BRepLib_ToolTriangulatedShape
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepPrimAPI import (
    BRepPrimAPI_MakeBox,
    BRepPrimAPI_MakeCylinder,
    BRepPrimAPI_MakePrism,
)
from OCP.GeomAbs import GeomAbs_C0
from OCP.GProp import GProp_GProps
from OCP.gp import gp_Ax2, gp_Circ, gp_Dir, gp_Pnt, gp_Vec
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
from OCP.StlAPI import StlAPI_Writer
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID
from OCP.TopExp import TopExp, TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Shape, TopoDS_Wire
from OCP.TopTools import TopTools_IndexedDataMapOfShapeListOfShape

from .models import Bounds, Circle, Document, Feature, Mesh, Polygon, Rectangle


class GeometryError(Exception):
    """An operation cannot produce a valid solid."""


def rounded_rectangle(rect: Rectangle, x: float, y: float) -> TopoDS_Wire:
    r = rect.cornerRadius
    dx, dy = rect.width / 2 - r, rect.depth / 2 - r
    centers = [(dx, dy), (-dx, dy), (-dx, -dy), (dx, -dy)]
    arcs = []
    for i, (cx, cy) in enumerate(centers):
        axis = gp_Ax2(gp_Pnt(x + cx, y + cy, rect.z), gp_Dir(0, 0, 1))
        circle = gp_Circ(axis, r)
        arcs.append(BRepBuilderAPI_MakeEdge(circle, i * pi / 2, (i + 1) * pi / 2).Edge())

    wire = BRepBuilderAPI_MakeWire()
    for i, arc in enumerate(arcs):
        # At the maximum radius one or both pairs of straight sides disappear.
        start = TopExp.LastVertex_s(arcs[i - 1])
        end = TopExp.FirstVertex_s(arc)
        if BRep_Tool.Pnt_s(start).Distance(BRep_Tool.Pnt_s(end)) > 1e-7:
            wire.Add(BRepBuilderAPI_MakeEdge(start, end).Edge())
        wire.Add(arc)
    return wire.Wire()


def extrude(feature: Feature, dx: float, dy: float) -> TopoDS_Shape:
    x, y, z = feature.x + dx, feature.y + dy, feature.z
    if isinstance(feature, Circle):
        axis = gp_Ax2(gp_Pnt(x, y, z), gp_Dir(0, 0, 1))
        return BRepPrimAPI_MakeCylinder(axis, feature.radius, feature.height).Shape()
    if isinstance(feature, Polygon):
        polygon = BRepBuilderAPI_MakePolygon()
        points = feature.points
        if points[-1] == points[0]:
            points = points[:-1]
        if len(points) < 3:
            raise GeometryError(f"{feature.name} needs at least three distinct points.")
        for index, (px, py) in enumerate(points):
            polygon.Add(gp_Pnt(x + px, y + py, z))
            # OCCT silently skips degenerate edges and can export a zero-volume prism.
            if index and not polygon.Added():
                raise GeometryError(f"Two points in {feature.name} are too close together.")
        polygon.Close()
        if not polygon.Added():
            raise GeometryError(f"The first and last points of {feature.name} are too close.")
        wire = polygon.Wire()
    elif feature.cornerRadius:
        wire = rounded_rectangle(feature, x, y)
    else:
        origin = gp_Pnt(x - feature.width / 2, y - feature.depth / 2, z)
        return BRepPrimAPI_MakeBox(origin, feature.width, feature.depth, feature.height).Shape()

    face = BRepBuilderAPI_MakeFace(wire, True).Face()
    if not BRepCheck_Analyzer(face).IsValid():
        raise GeometryError(f"Check {feature.name} for crossing or overlapping edges.")
    return BRepPrimAPI_MakePrism(face, gp_Vec(0, 0, feature.height)).Shape()


def build(document: Document) -> TopoDS_Shape | None:
    part = None
    for feature in document.features:
        if feature.hidden or (feature.operation == "cut" and part is None):
            continue
        try:
            for dx, dy in [(0, 0), *feature.copies]:
                tool = extrude(feature, dx, dy)
                if part is None:
                    part = tool
                    continue
                operation = BRepAlgoAPI_Cut if feature.operation == "cut" else BRepAlgoAPI_Fuse
                result = operation(part, tool)
                if not result.IsDone():
                    raise GeometryError(f"Cannot apply {feature.name}. Check its dimensions.")
                result.SimplifyResult()
                part = result.Shape()
            if not TopExp_Explorer(part, TopAbs_SOLID).More():
                part = None
        except GeometryError:
            raise
        except Exception as exc:
            raise GeometryError(f"Cannot build {feature.name}. Check its profile.") from exc
    if part is not None and not BRepCheck_Analyzer(part).IsValid():
        raise GeometryError("The features produce an invalid solid. Check their intersections.")
    return part


def triangulate(part: TopoDS_Shape) -> None:
    # Bound chord error in mm and angular error in radians, even on tiny holes.
    if not BRepMesh_IncrementalMesh(part, 0.025, False, 0.09).IsDone():
        raise GeometryError("Cannot triangulate the solid.")


def outlines(part: TopoDS_Shape) -> list[float]:
    """Use the same samples as the triangles. Skip cylinder seams and tangencies."""
    edges = TopTools_IndexedDataMapOfShapeListOfShape()
    TopExp.MapShapesAndAncestors_s(part, TopAbs_EDGE, TopAbs_FACE, edges)
    segments = []
    for i in range(1, edges.Extent() + 1):
        edge = TopoDS.Edge_s(edges.FindKey(i))
        faces = [TopoDS.Face_s(face) for face in edges.FindFromIndex(i)]
        if len(faces) == 2 and BRepLib.ContinuityOfFaces_s(edge, *faces, 1e-6) != GeomAbs_C0:
            continue
        location = TopLoc_Location()
        triangles = BRep_Tool.Triangulation_s(faces[0], location)
        path = BRep_Tool.PolygonOnTriangulation_s(edge, triangles, location)
        if path is None:
            continue
        transform = location.Transformation()
        previous = triangles.Node(path.Node(1)).Transformed(transform).Coord()
        for node in range(2, path.NbNodes() + 1):
            current = triangles.Node(path.Node(node)).Transformed(transform).Coord()
            segments.extend(previous)
            segments.extend(current)
            previous = current
    return segments


def mesh(part: TopoDS_Shape | None) -> Mesh:
    if part is None:
        return Mesh()
    triangulate(part)
    positions, normals, indices = [], [], []
    faces = TopExp_Explorer(part, TopAbs_FACE)
    while faces.More():
        face = TopoDS.Face_s(faces.Current())
        location = TopLoc_Location()
        triangles = BRep_Tool.Triangulation_s(face, location)
        if triangles is None:
            raise GeometryError("A face could not be tessellated.")
        BRepLib_ToolTriangulatedShape.ComputeNormals_s(face, triangles)
        transform = location.Transformation()
        reverse = face.Orientation() == TopAbs_REVERSED
        # OCCT numbers nodes starting from 1, WebGL from 0.
        offset = len(positions) // 3 - 1
        for i in range(1, triangles.NbNodes() + 1):
            positions.extend(triangles.Node(i).Transformed(transform).Coord())
            normal = triangles.Normal(i).Transformed(transform)
            if reverse:
                normal.Reverse()
            normals.extend(normal.Coord())
        for i in range(1, triangles.NbTriangles() + 1):
            a, b, c = triangles.Triangle(i).Get()
            if reverse:
                b, c = c, b
            indices.extend((offset + a, offset + b, offset + c))
        faces.Next()

    volume, area = GProp_GProps(), GProp_GProps()
    BRepGProp.VolumeProperties_s(part, volume)
    BRepGProp.SurfaceProperties_s(part, area)
    # Triangle samples can miss the extrema of a circular arc.
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(part, box, False, False)
    limits = box.Get()
    return Mesh(
        positions=positions,
        normals=normals,
        indices=indices,
        edges=outlines(part),
        bounds=Bounds(min=limits[:3], max=limits[3:]),
        volume=volume.Mass(),
        area=area.Mass(),
    )


def step(part: TopoDS_Shape) -> bytes:
    writer = STEPControl_Writer()
    output = BytesIO()
    if writer.Transfer(part, STEPControl_AsIs) != IFSelect_RetDone:
        raise GeometryError("Cannot convert this solid to STEP.")
    if writer.WriteStream(output) != IFSelect_RetDone:
        raise GeometryError("Cannot write STEP file.")
    return output.getvalue()


def stl(part: TopoDS_Shape) -> bytes:
    triangulate(part)
    writer = StlAPI_Writer()
    writer.ASCIIMode = False
    with TemporaryDirectory() as directory:
        path = Path(directory) / "model.stl"
        if not writer.Write(part, str(path)):
            raise GeometryError("Cannot write STL file.")
        return path.read_bytes()
