import json
HEAD=("Edit the reference image: keep exactly the same yellow cube-head character: clean solid cube head with no plate or lid on top, same face style, same blue headphone, "
"same flat yellow #FFC900 body, same proportions, same size on the canvas, same thick jet-black outline weight. ")
TAIL=(" Plain flat cream #FFF1D6 background everywhere, NO ground shadow, NO floor, NO ellipse under the feet. Flat solid colors, no gradients, no soft shading, no 3D render. No text.")
P={
"idle-neutral":"Pose: standing neutral and relaxed, front three-quarter view like the reference, both arms hanging, calm smile.",
"idle-squash":"Pose: the same standing pose but squashed slightly shorter and wider like a breathing idle frame, knees slightly bent, head a little lower, arms hanging, calm smile.",
"joy":"Pose: pure joy, both arms thrown straight up high with open hands, eyes closed into happy arcs, wide open smiling mouth, standing, body stretched slightly taller.",
"walk-1":"Pose: strict side view facing RIGHT, the cube head turned to the right in profile view showing the headphone, walking contact pose: right leg stepping far forward heel down, left leg back, left arm swinging forward, right arm back, full body visible head to toe.",
"walk-2":"Pose: strict side view facing RIGHT, the cube head in profile view showing the headphone, walking passing pose: one leg straight under the body, the other leg lifted with the knee bent passing forward, arms near the body, body slightly higher, full body visible head to toe.",
"walk-3":"Pose: strict side view facing RIGHT, the cube head in profile view showing the headphone, walking contact pose with the opposite legs: left leg stepping far forward, right leg back, right arm swinging forward, left arm back, full body visible head to toe.",
"walk-4":"Pose: strict side view facing RIGHT, the cube head in profile view showing the headphone, walking passing pose with the opposite leg lifted and the knee bent, body slightly lower, arms near the body, full body visible head to toe.",
"push":"Pose: strict side view facing RIGHT, the cube head in profile, leaning forward pushing with both arms extended straight forward to the right at shoulder height with open palms, one leg back braced, determined mischievous grin, full body visible.",
"fall-1":"Pose: tipping over backward, strict side view, body leaning back about 45 degrees to the LEFT, arms flailing up and out, one foot lifting off the ground, shocked wide-open O mouth and wide eyes, cube head in profile looking right, full body visible.",
"fall-2":"Pose: falling backward almost horizontal in mid-air, strict side view, body leaning back about 80 degrees to the LEFT, both arms thrown up, both legs kicked up, feet off the ground, shocked wide-open mouth and wide eyes, cube head in profile, full body visible.",
"water-splash":"Pose: standing in water up to the chest, only the head, shoulders and chest above a flat turquoise #19C3C0 water surface with a thick black outline along the waterline, both arms raised out of the water splashing, a few flat turquoise and white droplets with black outlines flying, eyes squeezed shut and mouth open laughing, front three-quarter view.",
"climb-1":"Pose: climbing out of a pool, wet: the character is hauling itself up onto the edge, both hands gripping a flat horizontal pool edge, one knee up, head down tired, wet hair-less cube head with a few flat turquoise droplet shapes with black outlines dripping, side view facing right, full body visible.",
"climb-2":"Pose: just climbed out of the pool, standing hunched and soaked, arms hanging and dripping, shivering, eyes half shut, flat turquoise droplet shapes with black outlines falling from the body and head, a flat turquoise puddle shape with black outline at the feet, front three-quarter view.",
"glass-hold":"Pose: standing proudly front three-quarter view holding a tall cocktail glass in the right hand at chest height, the glass flat with a thick black outline, pink #FF90E8 drink, an orange slice on the rim and a small paper umbrella, other arm relaxed, happy smile.",
"sip":"Pose: sipping a drink: the cube head tilted slightly back, eyes closed in bliss, a cocktail glass with pink #FF90E8 drink and a straw held up at the mouth with one hand, flat glass with thick black outline, other arm on the hip, front three-quarter view.",
"receive-surprised":"Pose: surprised: both eyes wide, small round open mouth, eyebrows raised, hands half raised in front of the chest as if something was just handed over, body leaning slightly back, front three-quarter view.",
"receive-happy":"Pose: delighted: holding a cocktail glass with pink #FF90E8 drink in both hands close to the chest, eyes closed in happy arcs, huge smile, cheeks blushed, little flat yellow sparkle stars with black outlines around, front three-quarter view.",
}
def req(i,name):
    return dict(index=i,endpoint_id="fal-ai/flux-pro/kontext",submission_key="gurt-anim-v1-"+name,input=dict(image_url="https://raw.githubusercontent.com/noxraine/party-game/feat/art-bible-v3/assets/art/approved/style-test-v3f/char-cube-yellow.png",aspect_ratio="1:1",output_format="png",prompt=HEAD+P[name]+TAIL))
if __name__=="__main__":
    import sys
    names=sys.argv[2:]; start=int(sys.argv[1])
    print(json.dumps([req(start+i,n) for i,n in enumerate(names)],ensure_ascii=False))
