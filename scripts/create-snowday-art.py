"""Original Glacier rink architecture and game-scale hockey puck.
blender --background --python scripts/create-snowday-art.py
All meshes/materials are authored here; no external model or image inputs.
"""
import bpy, math, json, hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];ART=ROOT/'art';OUT=ROOT/'dist/assets/maps';PROPS=ROOT/'dist/assets/snowday'
ART.mkdir(exist_ok=True);OUT.mkdir(parents=True,exist_ok=True);PROPS.mkdir(parents=True,exist_ok=True)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.read_factory_settings(use_empty=True)
colors=[(.025,.075,.12),(.08,.18,.25),(.12,.40,.54),(.10,.52,.75),(.87,.31,.08),(.60,.80,.85),(.79,.91,.94),(.22,.39,.46)]
verts=[[] for _ in colors];faces=[[] for _ in colors];parts=0
mats=[]
for i,c in enumerate(colors):
 m=bpy.data.materials.new('Glacier_'+str(i));m.diffuse_color=(*c,1);m.use_nodes=True;bs=m.node_tree.nodes['Principled BSDF'];bs.inputs['Base Color'].default_value=(*c,1);bs.inputs['Roughness'].default_value=.54 if i<6 else .8;bs.inputs['Metallic'].default_value=.18 if i<5 else .02;mats.append(m)
def box(x,y,z,w,d,h,mat):
 global parts
 parts+=1;vs=verts[mat];fs=faces[mat];base=len(vs)
 for a,b,c in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]:vs.append((x+a*w/2,-(z+b*d/2),y+c*h/2))
 for f in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]:fs.append(tuple(base+i for i in f))
def peak(x,z,r,h,material):
 global parts
 parts+=1;v=verts[material];f=faces[material];base=len(v)
 for n in range(6):
  a=n*math.tau/6;v.append((x+math.cos(a)*r,-(z+math.sin(a)*r),-.4))
 v.append((x-r*.1,-(z+r*.13),h))
 for n in range(6):f.append((base+n,base+(n+1)%6,base+6))
# The physics enclosure stays in the runtime; every solid below is beyond it.
for sign in [-1,1]:
 box(sign*43.5,.7,0,1.1,108,1.4,6);box(sign*43.5,1.55,0,1.3,108,.2,sign<0 and 3 or 4)
 for i in range(38):
  z=(i-18.5)*2.8;box(sign*43.7,3,z,.18,.18,3,7);box(sign*43.7,3,z,.08,2.55,2.75,5)
 for row in range(9):
  x=sign*(48+row*1.8);box(x,row*.82,0,1.8,112,.36,7)
  for col in range(36):
   z=(col-17.5)*3;box(x,row*.82+.44,z,1.0,1.3,.55,2 if (col+row)%4 else 3)
 for row in range(7):
  z=sign*(64+row*1.9);box(0,row*.9,z,94,1.9,.4,7)
  for col in range(34):box((col-16.5)*2.65,row*.9+.5,z,1.25,.95,.6,4 if (col+row)%3 else 6)
 for i in range(8):
  z=(i-3.5)*14;box(sign*66,11,z,.9,.9,22,1);box(sign*61,22.2,z,23,1.1,1.0,0);box(sign*52,20.4,z,3,.8,.2,5)
 box(0,15,sign*67,27,1.4,6.5,0);box(0,15,sign*66.2,24,.1,4.5,3 if sign<0 else 4)
 for i in range(6):box((i-2.5)*3.4,15.1,sign*66.1,1.7,.08,2.2,6)
# Original glacial skyline: asymmetric six-face mountains and broad snowy caps.
for n in range(28):
 a=n*math.tau/28;r=142+(n%4)*9;h=22+(n*13%35);x=math.sin(a)*r;z=math.cos(a)*r
 peak(x,z,15+n%7,h,2 if n%2 else 7);peak(x,z,9+n%4,h+3,6)
for n in range(14):
 a=n*math.tau/14;x=math.sin(a)*97;z=math.cos(a)*100
 box(x,6,z,4,5,12,1);box(x,12.4,z,5,6,.8,5)
for i in range(8):
 m=bpy.data.meshes.new('Glacier_batch_'+str(i));m.from_pydata(verts[i],[],faces[i]);m.update();o=bpy.data.objects.new('Glacier_original_'+str(i),m);bpy.context.collection.objects.link(o);m.materials.append(mats[i]);o['originalArtwork']=True;o['venue']='glacier'
for name,p in {'Pitch_Center':(0,0,0),'Pitch_Side_Left':(-40.96,0,0),'Pitch_Side_Right':(40.96,0,0),'Goal_Blue':(0,0,-51.2),'Goal_Orange':(0,0,51.2)}.items():
 o=bpy.data.objects.new(name,None);bpy.context.collection.objects.link(o);o.location=(p[0],-p[2],p[1])
bpy.context.scene['description']='Original Glacier hockey arena; calibrated playing enclosure supplied at runtime.'
bpy.ops.wm.save_as_mainfile(filepath=str(ART/'glacier.blend'),compress=True)
target=OUT/'glacier.glb';bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',export_animations=False,export_extras=True,export_yup=True)
raw=target.read_bytes();doc=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')]);triangles=sum(doc['accessors'][p['indices']]['count']//3 for m in doc['meshes'] for p in m['primitives'])
(OUT/'glacier.json').write_text(json.dumps({'id':'glacier','originalArtwork':True,'license':'MIT','blenderVersion':bpy.app.version_string,'sourceBlend':'art/glacier.blend','generator':'scripts/create-snowday-art.py','sourceProps':parts,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'triangles':triangles,'materialBatches':8,'textures':0},indent=2)+'\n')
# Puck uses a cylinder with a grippy rubber sidewall and original embossed face.
bpy.ops.wm.read_factory_settings(use_empty=True)
def material(name,color,rough=.75):
 m=bpy.data.materials.new(name);m.diffuse_color=(*color,1);m.use_nodes=True;b=m.node_tree.nodes['Principled BSDF'];b.inputs['Base Color'].default_value=(*color,1);b.inputs['Roughness'].default_value=rough;return m
rubber=material('Puck_Rubber',(.025,.038,.052));edge=material('Puck_Sidewall',(.075,.105,.13));mark=material('Puck_Engraved_Emblem',(.40,.69,.75),.5)
bpy.ops.mesh.primitive_cylinder_add(vertices=64,radius=1.2,depth=.32);puck=bpy.context.object;puck.name='Glacier_Puck';puck.data.materials.append(rubber);puck.data.materials.append(edge)
for poly in puck.data.polygons:poly.material_index=1 if len(poly.vertices)==4 else 0
for sign in [-1,1]:
 bpy.ops.mesh.primitive_torus_add(major_segments=48,minor_segments=4,major_radius=.75,minor_radius=.012,location=(0,0,sign*.1608));o=bpy.context.object;o.name='Puck_Engraved_Ring';o.data.materials.append(mark)
 bpy.ops.mesh.primitive_cylinder_add(vertices=6,radius=.30,depth=.005,location=(0,0,sign*.161));o=bpy.context.object;o.name='Puck_Hex_Emblem';o.data.materials.append(mark)
# Join emblem pieces into one draw; the body keeps its two authored materials.
bpy.ops.object.select_all(action='DESELECT')
for o in bpy.context.scene.objects:
 if o.type=='MESH' and o!=puck:o.select_set(True)
bpy.context.view_layer.objects.active=next(o for o in bpy.context.scene.objects if o.select_get());bpy.ops.object.join();bpy.context.object.name='Puck_Original_Emblems'
for o in bpy.context.scene.objects:
 if o.type=='MESH':o['originalArtwork']=True;o['purpose']='Original 1.2m-radius, .32m-thick hockey puck';o['license']='MIT'
bpy.context.scene['description']='Original hockey puck; visual embossing is decorative and physics uses the calibrated cylinder.'
bpy.ops.wm.save_as_mainfile(filepath=str(ART/'snowday-puck.blend'),compress=True)
bpy.ops.export_scene.gltf(filepath=str(PROPS/'puck.glb'),export_format='GLB',export_animations=False,export_extras=True,export_yup=True)
raw=(PROPS/'puck.glb').read_bytes();doc=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')]);triangles=sum(doc['accessors'][p['indices']]['count']//3 for m in doc['meshes'] for p in m['primitives'])
(PROPS/'puck.json').write_text(json.dumps({'originalArtwork':True,'license':'MIT','sourceBlend':'art/snowday-puck.blend','generator':'scripts/create-snowday-art.py','radius':1.2,'halfThickness':.16,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'triangles':triangles,'textures':0},indent=2)+'\n')
print('Exported Glacier',parts,'source pieces and',triangles,'puck triangles',flush=True)
