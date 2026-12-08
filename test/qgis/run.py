"""Build the shared test scenario in a real (headless) QGIS and dump it with qgis_snapshot.

    python3 test/qgis/run.py        # rewrites test/fixtures/qgis-state.json

The fixture is committed so the unit tests run without QGIS; rerun this after changing
tools/qgis_snapshot.py or the scenario.
"""
import json
import math
import os
import sys

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tools"))

from qgis.core import (  # noqa: E402
    QgsApplication, QgsCoordinateReferenceSystem, QgsFeature, QgsGeometry, QgsPointXY, QgsProject, QgsRectangle, QgsVectorLayer,
)
from qgis.gui import QgsMapCanvas  # noqa: E402

app = QgsApplication([], True)
app.initQgis()

from qgis_snapshot import snapshot  # noqa: E402

# same fixture maths as test/scenario.ts
CENTER = (7.44, 46.95)
M_LAT = 1 / 111195
M_LNG = M_LAT / math.cos(math.radians(CENTER[1]))


def at(east, north):
    return QgsPointXY(CENTER[0] + east * M_LNG, CENTER[1] + north * M_LAT)


project = QgsProject.instance()
project.setCrs(QgsCoordinateReferenceSystem("EPSG:3857"))

roads = QgsVectorLayer("LineString?crs=EPSG:4326&field=rid:string&field=name:string", "roads", "memory")
f = QgsFeature(roads.fields())
f.setAttributes(["main-st", "Main St"])
f.setGeometry(QgsGeometry.fromPolylineXY([at(-100, -20), at(170, -20), at(440, -20)]))
roads.dataProvider().addFeatures([f])

parcels = QgsVectorLayer("Polygon?crs=EPSG:4326&field=pid:integer&field=owner:string&field=value:double", "parcels", "memory")
feats = []
for pid, e0, owner, value in [(1, 0, "Ada", 100.5), (2, 120, "Grace", 250.0), (3, 240, "Edsger", 75.25)]:
    f = QgsFeature(parcels.fields())
    f.setAttributes([pid, owner, value])
    f.setGeometry(QgsGeometry.fromPolygonXY([[at(e0, 0), at(e0 + 100, 0), at(e0 + 100, 100), at(e0, 100), at(e0, 0)]]))
    feats.append(f)
parcels.dataProvider().addFeatures(feats)

# added bottom first: addMapLayer puts each new layer on top of the tree
project.addMapLayer(roads)
project.addMapLayer(parcels)
parcels.selectByExpression('"pid" IN (1, 3)')

canvas = QgsMapCanvas()
canvas.resize(800, 600)
canvas.show()
app.processEvents()
canvas.setDestinationCrs(QgsCoordinateReferenceSystem("EPSG:3857"))
canvas.setLayers([parcels, roads])
R = 6378137.0
cx = math.radians(CENTER[0]) * R
cy = math.log(math.tan(math.pi / 4 + math.radians(CENTER[1]) / 2)) * R
res = 156543.03392804097 / 2**15  # zoom 15
canvas.setExtent(QgsRectangle(cx - 400 * res, cy - 300 * res, cx + 400 * res, cy + 300 * res))
canvas.refresh()

state = snapshot(project, canvas=canvas, id_field={"parcels": "pid", "roads": "rid"})

out = os.path.join(ROOT, "test", "fixtures", "qgis-state.json")
with open(out, "w", encoding="utf-8") as fh:
    json.dump(state, fh, indent=1)
print("wrote", out, "with QGIS", __import__("qgis.core").core.Qgis.QGIS_VERSION)
app.exitQgis()
