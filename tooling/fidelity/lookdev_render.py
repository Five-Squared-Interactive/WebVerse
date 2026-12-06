# Copyright (c) 2019-2026 Five Squared Interactive
# SPDX-License-Identifier: MIT

# Render the corpus at the window pose with Blender's DEFAULT Material-Preview
# HDRI (forest.exr) as the world — the hypothesis for the "trees" the artist
# sees reflected in the window inside Blender's viewport.
import bpy, math, sys, mathutils
argv = sys.argv[sys.argv.index("--") + 1:]
OUT, W, H = argv[0], int(argv[1]), int(argv[2])
FEET = (float(argv[3]), float(argv[4]), float(argv[5]))
YAW = float(argv[6])
HDRI = argv[7]
PITCH = float(argv[8]) if len(argv) > 8 else 0.0
scene = bpy.context.scene
world = bpy.data.worlds.new("Lookdev")
scene.world = world
world.use_nodes = True
wnt = world.node_tree
bg = next(n for n in wnt.nodes if n.type == "BACKGROUND")
env = wnt.nodes.new("ShaderNodeTexEnvironment")
env.image = bpy.data.images.load(HDRI)
wnt.links.new(env.outputs["Color"], bg.inputs["Color"])
cam_obj = scene.camera
fx, fy = -math.sin(YAW), -math.cos(YAW)
yaw_z = math.atan2(fx, fy)
cam_obj.rotation_mode = "XYZ"
cam_obj.matrix_world = mathutils.Matrix.Identity(4)
cam_obj.location = mathutils.Vector((-FEET[0], -FEET[2], FEET[1] + 1.75))
cam_obj.rotation_euler = (math.pi / 2 - PITCH, 0.0, -yaw_z)
cam = cam_obj.data
cam.sensor_fit = "VERTICAL"; cam.lens_unit = "FOV"; cam.angle_y = 0.8
scene.render.resolution_x = W; scene.render.resolution_y = H
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = OUT
scene.view_settings.view_transform = "Standard"
for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
    try:
        scene.render.engine = engine; break
    except TypeError:
        continue
bpy.ops.render.render(write_still=True)
print("LOOKDEV_OK", OUT)
