"""Dump a QGIS project (and optionally a map canvas) as a map-assert MapState JSON.

Runs anywhere PyQGIS runs: the QGIS Python console, a plugin, or headless.

    from qgis_snapshot import snapshot, write_snapshot
    write_snapshot("/tmp/state.json")                     # current project, iface canvas if any
    state = snapshot(project, canvas=iface.mapCanvas())   # as a dict

Headless, against a saved project:

    python3 qgis_snapshot.py project.qgz state.json

The JSON is consumed directly by map-assert:  expect(JSON.parse(text)).toHaveFeatureSelected(1, 2)
"""
import json
import math
import sys

from qgis.core import (
    QgsCoordinateReferenceSystem,
    QgsCoordinateTransform,
    QgsLayerTreeLayer,
    QgsMapLayerType,
    QgsProject,
)

WGS84 = QgsCoordinateReferenceSystem("EPSG:4326")
# web-mercator metres per pixel at zoom 0 with 256px tiles
MERCATOR_Z0_RESOLUTION = 156543.03392804097


def _plain(value):
    """Attribute value as a JSON-serialisable Python value."""
    if value is None or (hasattr(value, "isNull") and value.isNull()):
        return None
    if isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if hasattr(value, "toString"):  # QDate, QTime, QDateTime
        try:
            from qgis.PyQt.QtCore import Qt

            return value.toString(Qt.ISODate)
        except Exception:
            return value.toString()
    return str(value)


def _layer_state(node, project, id_field, max_features):
    layer = node.layer()
    kind = {
        QgsMapLayerType.VectorLayer: "vector",
        QgsMapLayerType.RasterLayer: "raster",
        QgsMapLayerType.VectorTileLayer: "tile",
    }.get(layer.type(), "other")
    state = {
        "id": layer.id(),
        "name": layer.name(),
        "kind": kind,
        "visible": node.isVisible(),
        "opacity": layer.opacity(),
        "meta": {"crs": layer.crs().authid(), "source": layer.source()},
    }
    if kind != "vector":
        return state
    to_wgs = QgsCoordinateTransform(layer.crs(), WGS84, project)
    fields = layer.fields()
    wanted = id_field.get(layer.name()) if isinstance(id_field, dict) else id_field
    key = wanted if wanted and fields.indexOf(wanted) >= 0 else None

    def fid(feature):
        return _plain(feature[key]) if key else feature.id()

    features = []
    for i, f in enumerate(layer.getFeatures()):
        if i >= max_features:
            state["partial"] = True
            break
        geom = f.geometry()
        geometry = None
        if not geom.isNull():
            geom.transform(to_wgs)
            geometry = json.loads(geom.asJson(17))
        props = {fields[j].name(): _plain(f.attribute(j)) for j in range(fields.count())}
        features.append({"type": "Feature", "id": fid(f), "properties": props, "geometry": geometry})
    state["features"] = features
    if key:
        state["selectedIds"] = [_plain(f[key]) for f in layer.selectedFeatures()]
    else:
        state["selectedIds"] = list(layer.selectedFeatureIds())
    if layer.subsetString():
        state["meta"]["filter"] = layer.subsetString()
    renderer = layer.renderer()
    if renderer is not None:
        state["style"] = {"renderer": renderer.type()}
    return state


def _view_state(canvas, project):
    settings = canvas.mapSettings()
    to_wgs = QgsCoordinateTransform(settings.destinationCrs(), WGS84, project)
    center = to_wgs.transform(canvas.center())
    ext = to_wgs.transformBoundingBox(canvas.extent())
    view = {
        "center": [center.x(), center.y()],
        # QGIS rotates the map clockwise by `rotation` degrees, so screen-up bears -rotation
        "bearing": (-canvas.rotation()) % 360,
        "pitch": 0,
        "extent": [ext.xMinimum(), ext.yMinimum(), ext.xMaximum(), ext.yMaximum()],
        "scale": canvas.scale(),
    }
    mupp = canvas.mapUnitsPerPixel()
    if settings.destinationCrs().authid() == "EPSG:3857" and mupp > 0:
        # zoom is only defined for web mercator; elsewhere use extent / scale
        view["zoom"] = math.log2(MERCATOR_Z0_RESOLUTION / mupp)
    return view


def snapshot(project=None, canvas=None, id_field=None, max_features=100000):
    """Return the MapState dict.

    `id_field` names an attribute to use as feature id, either one name for all layers or a
    dict of layer name -> attribute. Provider feature ids are not stable across formats, so
    prefer an attribute; the default is the QGIS feature id."""
    project = project or QgsProject.instance()
    if canvas is None:
        try:
            from qgis.utils import iface

            canvas = iface.mapCanvas() if iface else None
        except Exception:
            canvas = None
    nodes = [n for n in project.layerTreeRoot().findLayers() if isinstance(n, QgsLayerTreeLayer) and n.layer()]
    # the layer tree lists the top layer first; MapState layers are bottom to top
    layers = [_layer_state(n, project, id_field, max_features) for n in reversed(nodes)]
    state = {"mapAssert": 1, "engine": "qgis", "layers": layers}
    if canvas is not None:
        state["view"] = _view_state(canvas, project)
    return state


def write_snapshot(path, **kwargs):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(snapshot(**kwargs), fh)
    return path


if __name__ == "__main__":
    from qgis.core import QgsApplication

    if len(sys.argv) < 3:
        sys.exit("usage: qgis_snapshot.py <project.qgs|qgz> <out.json> [id_field]")
    app = QgsApplication([], False)
    app.initQgis()
    proj = QgsProject.instance()
    if not proj.read(sys.argv[1]):
        sys.exit("could not read project " + sys.argv[1])
    write_snapshot(sys.argv[2], project=proj, id_field=sys.argv[3] if len(sys.argv) > 3 else None)
    app.exitQgis()
