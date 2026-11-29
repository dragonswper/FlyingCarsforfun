"""Original stadium reflection lighting, authored and baked in Blender.

blender -b -t 2 --python-exit-code 1 -P scripts/create-stadium-lighting.py
No photos, downloaded HDRIs or third-party models are used.
"""
import bpy
import hashlib
import json
import math
from pathlib import Path
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist/assets/lighting'
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 8
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 1
scene.render.resolution_x = 512
scene.render.resolution_y = 256
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'HDR'
scene.render.image_settings.color_mode = 'RGB'
scene.view_settings.view_transform = 'Standard'

world = scene.world = bpy.data.worlds.new('Original_Stadium_Ambience')
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
nodes.clear()
coords = nodes.new('ShaderNodeTexCoord')
separate = nodes.new('ShaderNodeSeparateXYZ')
mapped = nodes.new('ShaderNodeMapRange')
mapped.inputs['From Min'].default_value = -1
mapped.inputs['From Max'].default_value = 1
ramp = nodes.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].color = (.035, .055, .075, 1)
ramp.color_ramp.elements[1].color = (.25, .35, .45, 1)
background = nodes.new('ShaderNodeBackground')
background.inputs['Strength'].default_value = .8
output = nodes.new('ShaderNodeOutputWorld')
links.new(coords.outputs['Normal'], separate.inputs[0])
links.new(separate.outputs['Z'], mapped.inputs['Value'])
links.new(mapped.outputs[0], ramp.inputs[0])
links.new(ramp.outputs[0], background.inputs['Color'])
links.new(background.outputs[0], output.inputs[0])

def softbox(name, position, size, color, strength):
    bpy.ops.mesh.primitive_plane_add(size=1, location=position)
    panel = bpy.context.object
    panel.name = name
    panel.rotation_euler = (Vector((0, 0, 1.4)) - panel.location).to_track_quat('Z', 'Y').to_euler()
    panel.scale = (size[0], size[1], 1)
    material = bpy.data.materials.new(name + '_Emission')
    material.use_nodes = True
    shader = material.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Emission Color'].default_value = (*color, 1)
    shader.inputs['Emission Strength'].default_value = strength
    panel.data.materials.append(material)

# Wide overhead strip banks make clean highlights on curved paint and glass.
softbox('Cool_North_Stand', (-8, -4, 8), (2, 11), (.72, .86, 1), 7)
softbox('Warm_South_Stand', (8, 5, 7), (2, 9), (1, .83, .62), 5)
softbox('Roof_Diffusion', (0, 0, 13), (9, 6), (.85, .93, 1), 2.2)
softbox('Rim_Floodlight', (3, -11, 6), (3, 1), (1, .95, .85), 12)
camera_data = bpy.data.cameras.new('Panoramic_Lighting_Bake')
camera_data.type = 'PANO'
camera_data.panorama_type = 'EQUIRECTANGULAR'
camera = bpy.data.objects.new('Panoramic_Lighting_Bake', camera_data)
scene.collection.objects.link(camera)
camera.location = (0, 0, 1.4)
camera.rotation_euler = (math.pi / 2, 0, 0)
scene.camera = camera
scene['originalArtwork'] = True
scene['license'] = 'MIT'
scene['purpose'] = 'Small HDR reflection probe; no runtime geometry or light objects.'
source = 'art/stadium-lighting.blend'
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / source), compress=True)
image = OUT / 'stadium-reflections.hdr'
scene.render.filepath = str(image)
bpy.ops.render.render(write_still=True)
data = image.read_bytes()
(OUT / 'stadium-reflections.json').write_text(json.dumps({
    'originalArtwork': True, 'license': 'MIT', 'blenderVersion': bpy.app.version_string,
    'sourceBlend': source, 'generator': 'scripts/create-stadium-lighting.py',
    'width': 512, 'height': 256, 'encoding': 'Radiance RGBE, scene-linear HDR',
    'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
}, indent=2) + '\n')
