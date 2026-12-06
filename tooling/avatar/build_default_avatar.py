# Copyright (c) 2019-2026 Five Squared Interactive
# SPDX-License-Identifier: MIT

#
#
# The default avatar: a small rigged mannequin with two clips, idle
# and walk, built from nothing by this script and exported to
# public/avatars/default.glb. Regenerable on purpose - the asset in the repo
# is this script's output and nothing else, so there is no question of
# where it came from or what may be done with it.
#
#   blender --background --factory-startup --python build_default_avatar.py -- <out.glb>
#
# Why a mannequin and not an earlier avatar creator's export: that export
# is malformed glTF (texture references with no index; vertices weighted to
# bones the exporter pruned), so this builds a comparable one instead - a
# humanoid at human scale that walks - and it is
# about 240 KB rather than 3 MB, which matters because every person in a room
# loads it.
#
# Proportions: 1.75 m tall, feet on y=0 at the origin, facing -Z in Blender
# terms (which the glTF exporter's Y-up conversion turns into facing +Z, the
# shell's "yaw 0" direction).

import math
import sys

import bpy
from mathutils import Vector

HEIGHT = 1.75
FPS = 24


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_box(name, size, location, collection):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = Vector(size)
    bpy.ops.object.transform_apply(scale=True)
    # A little bevel reads as a body rather than a pile of bricks, at
    # almost no vertex cost.
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width = min(size) * 0.25
    mod.segments = 2
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def build_body():
    """One joined mesh, in parts named for the bones that will own them."""
    parts = []
    h = HEIGHT
    # Feet on the ground: every location is a box centre.
    s = h / 1.75
    # Blender is Z-UP: a box is (width, depth, height), a location is (x, y, z)
    # with z the height off the ground and -y forward.
    parts.append(add_box("hips", (0.34, 0.22, 0.16), (0, 0, 0.98 * s), None))
    parts.append(add_box("spine", (0.32, 0.20, 0.30), (0, 0, 1.22 * s), None))
    parts.append(add_box("chest", (0.38, 0.22, 0.26), (0, 0, 1.48 * s), None))
    parts.append(add_box("neck", (0.10, 0.10, 0.08), (0, 0, 1.63 * s), None))
    parts.append(add_box("head", (0.20, 0.22, 0.24), (0, 0, 1.76 * s - 0.12), None))
    for side, sx in (("L", 1), ("R", -1)):
        parts.append(add_box(f"upper_arm.{side}", (0.10, 0.10, 0.30), (sx * 0.27, 0, 1.42 * s), None))
        parts.append(add_box(f"forearm.{side}", (0.09, 0.09, 0.28), (sx * 0.27, 0, 1.13 * s), None))
        parts.append(add_box(f"hand.{side}", (0.08, 0.05, 0.10), (sx * 0.27, 0, 0.94 * s), None))
        parts.append(add_box(f"thigh.{side}", (0.14, 0.14, 0.44), (sx * 0.10, 0, 0.70 * s), None))
        parts.append(add_box(f"shin.{side}", (0.12, 0.12, 0.42), (sx * 0.10, 0, 0.27 * s), None))
        parts.append(add_box(f"foot.{side}", (0.12, 0.24, 0.08), (sx * 0.10, -0.05, 0.04), None))
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    body = bpy.context.active_object
    body.name = "Body"
    # The material a person's colour goes on is named "tint"
    # (profiles/client-hints.md); anything else on the model keeps its own.
    mat = bpy.data.materials.new("tint")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.55, 0.62, 0.72, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.7
    body.data.materials.append(mat)
    return body


# (bone, head, tail, parent) in Blender Z-up; heights as fractions of HEIGHT/1.75
BONES = [
    ("hips", (0, 0, 0.92), (0, 0, 1.08), None),
    ("spine", (0, 0, 1.08), (0, 0, 1.36), "hips"),
    ("chest", (0, 0, 1.36), (0, 0, 1.58), "spine"),
    ("neck", (0, 0, 1.58), (0, 0, 1.66), "chest"),
    ("head", (0, 0, 1.66), (0, 0, 1.90), "neck"),
    ("upper_arm.L", (0.22, 0, 1.56), (0.27, 0, 1.28), "chest"),
    ("forearm.L", (0.27, 0, 1.28), (0.27, 0, 1.00), "upper_arm.L"),
    ("hand.L", (0.27, 0, 1.00), (0.27, 0, 0.88), "forearm.L"),
    ("upper_arm.R", (-0.22, 0, 1.56), (-0.27, 0, 1.28), "chest"),
    ("forearm.R", (-0.27, 0, 1.28), (-0.27, 0, 1.00), "upper_arm.R"),
    ("hand.R", (-0.27, 0, 1.00), (-0.27, 0, 0.88), "forearm.R"),
    ("thigh.L", (0.10, 0, 0.92), (0.10, 0, 0.48), "hips"),
    ("shin.L", (0.10, 0, 0.48), (0.10, 0, 0.06), "thigh.L"),
    ("foot.L", (0.10, 0, 0.06), (0.10, -0.18, 0.02), "shin.L"),
    ("thigh.R", (-0.10, 0, 0.92), (-0.10, 0, 0.48), "hips"),
    ("shin.R", (-0.10, 0, 0.48), (-0.10, 0, 0.06), "thigh.R"),
    ("foot.R", (-0.10, 0, 0.06), (-0.10, -0.18, 0.02), "shin.R"),
]


def build_armature():
    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    arm = bpy.context.active_object
    arm.name = "Armature"
    arm.data.name = "Armature"
    eb = arm.data.edit_bones
    for b in list(eb):
        eb.remove(b)
    s = HEIGHT / 1.75
    made = {}
    for name, head, tail, parent in BONES:
        b = eb.new(name)
        b.head = Vector((head[0] * s, head[1] * s, head[2] * s))
        b.tail = Vector((tail[0] * s, tail[1] * s, tail[2] * s))
        if parent:
            b.parent = made[parent]
        made[name] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def skin(body, arm):
    """Each box part is named for its bone: weight it 1.0 to that bone. Rigid, honest, tiny."""
    # Vertex groups per bone, assigned by which part's box the vertex came from.
    # After the join the parts are contiguous vertex ranges in join order; the
    # simplest robust assignment is by proximity to the bone's midpoint.
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    groups = {}
    for name, head, tail, _ in BONES:
        groups[name] = body.vertex_groups.new(name=name)
    s = HEIGHT / 1.75
    mids = {name: Vector(((h[0] + t[0]) / 2 * s, (h[1] + t[1]) / 2 * s, (h[2] + t[2]) / 2 * s)) for name, h, t, _ in BONES}
    # Bones weighted by the part's centre, so a whole box moves with one bone.
    # Identify each vertex's part by the nearest part centre (parts do not
    # overlap in any way that makes this ambiguous at these proportions).
    part_centres = {}
    for name, h, t, _ in BONES:
        part_centres[name] = mids[name]
    assignments = {name: [] for name in groups}
    world = body.matrix_world
    for v in bm.verts:
        co = world @ Vector(v.co)
        best = min(part_centres.items(), key=lambda kv: (co - kv[1]).length_squared)[0]
        assignments[best].append(v.index)
    bm.free()
    for name, idx in assignments.items():
        if idx:
            groups[name].add(idx, 1.0, "REPLACE")
    body.parent = arm
    mod = body.modifiers.new("Armature", "ARMATURE")
    mod.object = arm


def key(pose_bone, frame, rot_euler=None):
    if rot_euler is not None:
        pose_bone.rotation_mode = "XYZ"
        pose_bone.rotation_euler = rot_euler
        pose_bone.keyframe_insert("rotation_euler", frame=frame)


def make_actions(arm):
    """Two clips: idle (a breath and a sway) and walk (a stride). Both loop."""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    pb = arm.pose.bones

    # --- idle: 48 frames, gentle chest rise and a slow sway ----------------
    idle = bpy.data.actions.new("idle")
    arm.animation_data_create()
    arm.animation_data.action = idle
    for f, chest, sway in ((1, 0.0, 0.0), (24, 0.03, 0.015), (48, 0.0, 0.0)):
        key(pb["chest"], f, (chest, 0, 0))
        key(pb["spine"], f, (0, 0, sway))
        key(pb["upper_arm.L"], f, (0.02 * (f / 24), 0, 0))
        key(pb["upper_arm.R"], f, (0.02 * (f / 24), 0, 0))
    idle.use_frame_range = True
    idle.frame_range = (1, 48)
    # Push to an NLA track so a second action can be authored on the same rig.
    track = arm.animation_data.nla_tracks.new()
    track.name = "idle"
    track.strips.new("idle", 1, idle)

    # --- walk: 24 frames, legs and arms in opposition ----------------------
    walk = bpy.data.actions.new("walk")
    arm.animation_data.action = walk
    swing = math.radians(28)
    bend = math.radians(30)
    arm_swing = math.radians(22)
    for f, phase in ((1, 0.0), (7, 0.5), (13, 1.0), (19, 1.5), (25, 2.0)):
        a = math.sin(phase * math.pi)
        key(pb["thigh.L"], f, (swing * a, 0, 0))
        key(pb["thigh.R"], f, (-swing * a, 0, 0))
        # Knees bend when the leg is behind.
        key(pb["shin.L"], f, (-bend * max(0.0, -a), 0, 0))
        key(pb["shin.R"], f, (-bend * max(0.0, a), 0, 0))
        key(pb["upper_arm.L"], f, (-arm_swing * a, 0, 0))
        key(pb["upper_arm.R"], f, (arm_swing * a, 0, 0))
        key(pb["hips"], f, (0, 0, 0))
        key(pb["spine"], f, (0, 0, math.radians(3) * a))
    walk.use_frame_range = True
    walk.frame_range = (1, 25)
    track2 = arm.animation_data.nla_tracks.new()
    track2.name = "walk"
    track2.strips.new("walk", 1, walk)
    arm.animation_data.action = None
    bpy.ops.object.mode_set(mode="OBJECT")


def export(path):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_skins=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_nla_strips=True,
        export_frame_range=True,
        export_force_sampling=True,
        export_materials="EXPORT",
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
    )


def material(name, rgb, roughness):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def build_eyes(arm):
    """Two simple eyes on the face: a white and a dark pupil each.

    Parented to the head BONE, so they turn with the head in every clip and
    need no skinning. Their materials are not "tint", so a person's colour
    leaves them white and dark. The face is the head box's -Y side (Blender
    -Y is the exported +Z, the way the avatar faces).
    """
    s = HEIGHT / 1.75
    white = material("eye-white", (0.95, 0.95, 0.95), 0.4)
    pupil = material("eye-pupil", (0.04, 0.04, 0.06), 0.3)
    head_z = 1.76 * s - 0.12
    eye_z = head_z + 0.035
    face_y = -0.11
    eyes = []
    for side, sx in (("L", 1), ("R", -1)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.027, location=(sx * 0.048, face_y + 0.012, eye_z))
        w = bpy.context.active_object
        w.name = f"eye_white.{side}"
        w.data.materials.append(white)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.014, location=(sx * 0.048, face_y - 0.011, eye_z))
        p = bpy.context.active_object
        p.name = f"eye_pupil.{side}"
        p.data.materials.append(pupil)
        eyes += [w, p]
    head = arm.data.bones["head"]
    for e in eyes:
        world = e.matrix_world.copy()
        e.parent = arm
        e.parent_type = "BONE"
        e.parent_bone = head.name
        e.matrix_world = world
    return eyes


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv:
        print("usage: build_default_avatar.py -- <out.glb>")
        sys.exit(2)
    out = argv[0]
    clear_scene()
    bpy.context.scene.render.fps = FPS
    body = build_body()
    arm = build_armature()
    bpy.ops.object.select_all(action="DESELECT")
    skin(body, arm)
    build_eyes(arm)
    make_actions(arm)
    export(out)
    print(f"DEFAULT_AVATAR_OK {out}")


main()
