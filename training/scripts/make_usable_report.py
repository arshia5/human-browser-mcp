"""Build the current measured research/training report, preserving failed trials."""
from pathlib import Path
import json, hashlib
from collections import Counter
from xml.sax.saxutils import escape
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Image, Table, TableStyle, PageBreak
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.lib.enums import TA_LEFT

ROOT=Path(__file__).resolve().parents[1]
def read(p): return json.loads((ROOT/p).read_text())
cv=read('artifacts/pointing_v3/nested_rendered/results.json')
scroll=read('artifacts/research_v2/scroll_rendered_fresh_results.json')
typing=read('artifacts/research_v2/typing_fresh_results.json')
runtime=read('artifacts/usable_models/runtime_checks.json')
registry=read('artifacts/usable_models/registry.json')
state=read('artifacts/pointing_v3/preparation_state.json')
counts=Counter()
for session in state['sessions'].values(): counts.update(session['stats'])
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name='Body',fontName='Helvetica',fontSize=10,leading=14,spaceAfter=8,textColor=colors.HexColor('#223045')))
styles.add(ParagraphStyle(name='SmallBody',parent=styles['Body'],fontSize=8.3,leading=11,spaceAfter=6))
styles.add(ParagraphStyle(name='ReportTitle',fontName='Helvetica-Bold',fontSize=27,leading=32,spaceAfter=18,textColor=colors.HexColor('#173c5b')))
styles['Heading1'].textColor=colors.HexColor('#173c5b'); styles['Heading1'].fontSize=20; styles['Heading1'].leading=25
styles['Heading2'].fontSize=12; styles['Heading2'].leading=16
story=[]
def p(text,small=False): story.append(Paragraph(text,styles['SmallBody' if small else 'Body']))
def heading(text): story.append(Paragraph(text,styles['Heading1'])); story.append(Spacer(1,10))
def sub(text): story.append(Paragraph(text,styles['Heading2']))
def page(title):
 if story: story.append(PageBreak())
 heading(title)
def fig(name,width=495,maxheight=285):
 path=ROOT/'output/report_figures'/name; w,h=ImageReader(str(path)).getSize(); scale=min(width/w,maxheight/h)
 story.append(Image(str(path),width=w*scale,height=h*scale)); story.append(Spacer(1,8))
def table(rows,widths=None):
 data=[[Paragraph(escape(str(v)),styles['SmallBody']) for v in row] for row in rows]
 t=Table(data,colWidths=widths or [495/len(rows[0])]*len(rows[0]),hAlign='LEFT',repeatRows=1)
 t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e7eff5')),('VALIGN',(0,0),(-1,-1),'TOP'),('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#a6b8c7')),('LINEBELOW',(0,1),(-1,-1),.25,colors.HexColor('#dce3e8')),('LEFTPADDING',(0,0),(-1,-1),7),('RIGHTPADDING',(0,0),(-1,-1),7),('TOPPADDING',(0,0),(-1,-1),6),('BOTTOMPADDING',(0,0),(-1,-1),4)]))
 story.append(t); story.append(Spacer(1,10))
def pct(x): return f'{100*x:.2f}%'
def summary_runs(records): return [[r['seed'],f"{max(r['KS']):.4f}",pct(max(r['median_relative_error'])),'PASS' if r['gates_pass'] else 'FAIL'] for r in records]

story.append(Paragraph('Generative human<br/>interaction models',styles['ReportTitle']))
p('Training, model selection, evaluation and usable inference bundle<br/><b>24 November 2026 | Apple M2 Max, 32 GB RAM</b>')
p('Three trained conditional generators now produce mouse trajectories, scrolling schedules and per-character typing delays. The bundle is operationally verified and suitable for experimentation within the measured scope below. The models output arrays and CSV schedules; they do not inject operating-system input.')
table([['Task','Selected architecture','Evidence'],['Mouse','Conditional empirical functional mixture; continuous local interpolation','40,832 movements / 101 people. Internal nested subject CV: population checks pass; 4/5 folds pass individually.'],['Scroll','Conditional functional mixture; training-fitted duration regression','461 bouts from 8 fresh participants. Three seeds pass at the actual 120 Hz renderer.'],['Typing','Persistent latent tempo + character-conditioned mixture autoregression','27,668 neural parameters. 267 usable fresh people; distribution, likelihood and long-text checks pass.']],[55,210,230])
p('<b>Architecture answer:</b> the selected models are neither transformers nor LSTMs. Mouse and scrolling use nonparametric generative densities. Typing uses character embeddings and a small MLP to parameterize a stable five-component timing mixture. Earlier CVAEs, a GRU, Gaussian mixtures and Real NVP flows were actually trained; their failures informed the changes.')
p('<b>Important qualification:</b> mouse evidence is internal cross-validation after substantial research on this corpus, not an untouched external confirmation. One fold still misses the median thresholds. Passing population summaries does not prove realism for every person, device, distance or application.')
sub('How to read this report')
p('Pages 2-3 cover data and research decisions; pages 4-6 mouse behavior and validation; pages 7-8 scrolling; pages 9-10 typing; pages 11-12 practical use, reproduction and sources. All numerical tables are derived from saved experiment JSON files.')

page('Data, integrity and preprocessing')
table([['Dataset','Role and retained data','Terms / provenance'],['ABCurves static v2.0.0','Mouse: 116 sessions, 101 participants, 40,832 accepted acquisitions','Optima Manent; data CC BY 4.0. Full published 1.7 GB archive SHA verified.'],['EOTT / Eye of the Typer','Scroll: 2,937 bouts; 2,048 training centers. Event logs only, no videos.','Brown HCI / Papoutsaki et al. Public research download; separate dataset license not identified.'],['136M Keystrokes','Typing: 1,000 downloaded training-era participants, 889 usable; 711 training people. Another 300 fetched for fresh evaluation.','Dhakal et al.; research/non-commercial with attribution. Member ZIP CRCs and local hashes retained.'],['AdSERP and Shen','Initial and intermediate mouse/scroll experiments; failures retained','Both source records state CC BY 4.0. Not the selected mouse source.']],[90,230,175])
p('ABCurves is read through an independent Python adapter. It verifies the collection SHA, inner ZIP hashes, consumed artifact hashes, consumed journal line CRCs, native-report block CRCs, descriptor identity, report sequence and clock monotonicity. This is <b>not</b> the upstream Windows semantic validator, nor a claim that every unused witness was semantically validated.')
p('Keep successful, uninterrupted click acquisitions only when native displacement agrees with the recorded camera within max(3 counts, 2% of camera displacement). Use the recorded pixel-per-count mapping. Do not invent a gain correction for mismatched devices. Initial reaction time is excluded; pauses within movement remain. No straightness, curvature or path-ratio filter is applied.')
table([['ABCurves event disposition','Count']]+[[k.replace('_',' '),f'{counts[k]:,}'] for k in ['events','accepted','nonclick_or_technical','misalignment','bad_kinematics','invalid_render','timestamp_quality']],[360,135])
p('Only 27.5% of source events become modeled bouts. This technical filtering can bias the retained population. The typing adapter handles literal quotes, embedded tabs and invalid UTF-8 explicitly; unsupported characters, modifiers/editing and intervals outside 5 ms-10 s break usable sequences.',True)

page('Research decisions and rejected models')
table([['Stage','What was trained / changed','Observed result'],['Initial neural models','Mouse and scroll: CVAE, two 256-unit SiLU layers per encoder/decoder, latent 16, 64 samples, 60 epochs. Typing: 2-layer GRU, hidden 128, five lognormal components, 15 epochs.','CVAE prior samples had poor kinematics. GRU short-window likelihood improved, but long sequences accelerated.'],['Intermediate motion densities','PCA + full-covariance conditional GMM; amplitude-normalized GMM; functional interpolation; conditional Real NVP; validation-only time/arc calibration.','Shen functional candidate passed validation, then failed fresh acceleration median by about 47%. Not accepted as a final pass.'],['New controlled mouse data','ABCurves target-acquisition evidence; same-source CVAE and Real NVP baselines trained for 60 epochs each.','Both neural baselines failed original 64-node validation gates. This is evidence about these implementations, not every possible neural architecture.'],['Renderer-aware selection','First controlled fixed-split kernel failed fresh acceleration. Replaced 64-node selection with 120 Hz evaluation and nested subject-separated selection.','Current population CV passes; one outer fold remains a failure. Original failures remain on disk.'],['Typing replacement','Persistent training-person tempo bank plus bounded autoregression; 30 epochs, AdamW, learning rate 0.001.','Fresh likelihood and timing checks pass; persistent tempo prevents the earlier systematic long-text speed drift.']],[75,225,195])
fig('typing_drift_comparison.png',maxheight=190)
p('WPM plots are normalized to each sample\'s first 200-character window. Seeds choose different latent styles in the two architectures, so absolute WPM values are not paired-person comparisons. A model can fit short examples and still behave badly during long generation.',True)

page('Mouse: complete stochastic paths')
p('Input: start and destination screen coordinates. The model conditions on log distance and direction cosine/sine. Each training example stores 62 interior XY residuals around an endpoint bridge plus log duration (125 values). Translation, rotation and distance normalization allow retargeting to new endpoints. Target radius is marginalized over recorded tasks rather than supplied as an input.')
p('A distance-weighted condition kernel selects one of 300 nearby centers. A continuous 1%-3% blend with a similar shape produces a new curve while keeping timing and geometry coupled. Sixteen PCA coordinates find shape neighbors only; output geometry is not truncated to sixteen dimensions. The model deliberately retains recorded centers: it is a statistical generator, not a neural model that forgets the examples.')
fig('mouse_examples.png',maxheight=285)
p('<b>Curves and wobble:</b> the output can bend away from the straight line and make corrective deviations near the destination because those residuals come from recorded human acquisitions. It does not force a random sinusoidal wobble on every movement. Some real movements are nearly straight. Endpoint positions are exact; durations and intermediate samples vary.')
table([['Deployment setting','Value'],['Training centers / participants','40,832 / 101'],['Neighbors / local blend','300 / uniform 0.01-0.03'],['Duration correction / extra time scale','Disabled / 1.0'],['Recorded distance range',f"{registry['mouse']['supported_training_distance_px'][0]:.1f}-{registry['mouse']['supported_training_distance_px'][1]:.1f} pixels"],['Renderer','World-coordinate PCHIP, default 120 Hz']],[230,265])

page('Mouse: measured population similarity')
p('Five outer folds exclude each participant completely from both fitting and inner parameter selection. Each fold has 15 inner-validation people and 20 or 21 outer-test people. Settings are chosen using inner seeds 13/37/71; outer generation uses seeds 2026/2027/2028. All folds and all tested outer seeds are retained. This is <b>internal nested subject CV</b>, not a fresh external study.')
p('Real and generated schedules use identical world-coordinate PCHIP at 120 Hz and finite-difference derivatives. Features: duration, path length / endpoint distance, maximum lateral deviation / distance, peak speed and peak acceleration. Gates require KS distance at most 0.15 and relative median error at most 15% for every feature and seed. KS is a distribution distance here, not a p-value.')
fig('mouse_cv_distributions.png',maxheight=310)
table([['Population seed','Maximum KS','Maximum median error','Result']]+summary_runs(cv['population_out_of_subject']),[120,120,135,120])
p('All 40,832 reference bouts contribute once to the pooled out-of-subject distribution. This is bout-weighted population similarity, not equal weighting by participant. No confidence interval or per-person fidelity claim is established. Deployment settings are modes of inner choices, then the final density is fitted to all accepted data; the CV estimate belongs to that procedure, not an in-sample test of the final checkpoint.',True)

page('Mouse: fold failures and limitations')
rows=[['Outer fold','People / bouts','Max KS','Max median error','All seeds']]
for f in cv['folds']:
 rows.append([f['fold']+1,f"{f['test_people']} / {f['test_examples']:,}",f"{max(max(r['KS']) for r in f['outer_tests']):.4f}",pct(max(max(r['median_relative_error']) for r in f['outer_tests'])),'PASS' if all(r['gates_pass'] for r in f['outer_tests']) else 'FAIL'])
table(rows,[75,125,90,115,90])
fig('mouse_fold_checks.png',maxheight=225)
p('<b>One of five folds fails.</b> Its duration and acceleration medians differ too much (maximum 19.0%). Pooled similarity can mask group differences. The first fixed-split model also failed on 16 fresh people / 5,503 bouts: peak acceleration median error was about 20%, and rendered KS reached 0.174. These results are not relabeled as successes.')
p('The first selection measured derivatives on 64 normalized time nodes, whereas deployment renders at a fixed 120 Hz. Its validation time scale of 1.2 reduced acceleration too far. Renderer-aware inner selection mostly chooses 1.0. The later internal CV is useful diagnostic evidence, but earlier exposure to this corpus prevents calling it an untouched confirmation.')
p('Screen-aware sampling first rejects out-of-bounds draws. A fallback attenuates deviations around a bounded bridge if needed. Both policies alter the unconditional path distribution; their operating safety was tested, but the population realism scores above do not validate every edge-conditioned path. Distances outside the recorded 20-957 pixel range are flagged as extrapolation in metadata.')

page('Scroll: learn page-motion kinetics')
p('Input: desired amount and direction. Output columns are time, cumulative position, velocity and acceleration. Units are <b>rendered page displacement in CSS pixels</b>. They include browser scrolling effects and do not identify physical wheel notches, raw trackpad deltas or macOS gain.')
p('Training uses 2,048 EOTT bouts from the subject-separated training set. The functional kernel has 10 condition neighbors, 1%-3% local shape interpolation and a log-distance duration slope fitted on training data. A normalized monotone progress representation preserves exact displacement and prevents accidental reversal. Position is rendered with PCHIP; speed and acceleration are calculated from that same position schedule.')
fig('scroll_examples.png',maxheight=270)
p('The frozen model was evaluated on 461 bouts from eight previously unused EOTT participants. Both the original normalized-node evaluation and a separate actual-renderer evaluation passed for three seeds. The test subjects were not used to fit the density or duration calibration.')
table([['120 Hz seed','Maximum KS','Maximum median error','Result']]+summary_runs(scroll['records']),[120,120,135,120])
p('Gates use the same 0.15 KS and 15% relative-median bounds for duration, peak absolute speed and peak absolute acceleration. The held-out reference amounts condition generation. This verifies the tested amount population; it does not verify arbitrary large extrapolation or native input reproduction.',True)

page('Scroll: distribution and long commands')
fig('scroll_fresh_distributions.png',maxheight=205)
fig('scroll_composition.png',maxheight=210)
p('Large commands are composed from supported-size learned bouts, with short same-direction pause gaps sampled from training logs. A 12,000-pixel example uses seven bouts; the operating test also covers 100,000 pixels (56 bouts). Total signed displacement remains exact, and reported derivatives match the final composed schedule.')
p('Composition is an explicit runtime policy, not a learned long-document planning model. Gaps come from 512 stored training observations between 0.25 and 1 second. Different page boundaries or content may require the consumer to stop or change the plan. The measured single-bout human distribution does not validate a 100,000-pixel command as humanlike.')
p('Up and down were evaluated. Left and right reuse the vertical kinetic profile with a changed axis and are marked as unvalidated horizontal transfer. Supply positive magnitude with an explicit direction, or use signed amount without direction. Invalid combinations are rejected clearly.')
p('EOTT attribution is included with the model. Its public page has a GPLv3 footer but no separate dataset-specific license was identified. Because this checkpoint retains derived trajectory centers, preserve attribution and clarify redistribution terms before publishing it.',True)

page('Typing: stable persistent tempo')
p('Input: printable ASCII text. Output: one nonnegative delay per character in seconds; the first delay is zero. The learned quantity is time between key-down events. The model does not generate key-up timings, mistakes, correction actions or language composition latency.')
p('Each adjacent character pair uses two 24-dimensional embeddings (48 inputs), followed by two 128-unit SiLU layers. The output gives five mixture weights, offsets, scales and autoregression coefficients: <b>27,668 trainable parameters</b>. A latent mean/scale is sampled once per call from an anonymous training-person style bank and persists across the whole input.')
p('In log seconds: y[t] = m + s*mu[k] + phi[k]*(y[t-1]-m) + s*sigma[k]*epsilon. The network bounds |phi| below 0.85, bounds offsets and keeps scales positive. Intervals are explicitly clipped to 5 ms-10 s, matching preprocessing guards. A persistent tempo avoids hidden-state drift without needing an LSTM or transformer.')
fig('typing_training_and_stability.png',maxheight=235)
table([['Training setting','Value'],['Data','711 training people; 21,705 training windows'],['Validation','89 people; 2,588 windows'],['Optimization','30 epochs, AdamW, learning rate 0.001, 4 CPU threads'],['Selected epoch / validation marginal NLL','30 / 0.70128 in log seconds']],[230,265])
p('Training conditions on each training person\'s known style. Validation integrates over 96 training-only styles, with one persistent style per window. These are different conditioning settings; the train/validation gap is not a conventional directly comparable overfitting gap. The notebook re-executes full training in roughly one minute on this machine; the saved 0.303-second evaluate-only field is not a training duration.',True)

page('Typing: fresh people and long input')
p('A separate download selected 300 participants absent from every earlier cached training/validation/test participant file. After the same parser and scope rules, 267 people, 8,292 windows and 156,044 intervals are usable. They were not used to fit or select the final model.')
table([['Fresh likelihood, log seconds','NLL (lower is better)'],['Persistent-tempo mixture, marginal over training styles',f"{typing['marginal_NLL_log_seconds']:.6f}"],['Single-lognormal training baseline',f"{typing['single_lognormal_NLL_log_seconds']:.6f}"]],[365,130])
fig('typing_fresh_distribution.png',maxheight=190)
table([['Seed','KS','Wasserstein (s)','Median error','Long-text drift']]+[[r['seed'],f"{r['KS']:.4f}",f"{r['W1_s']:.4f}",pct(r['median_relative_error']),pct(typing['long_first_last_relative_drift'][i])] for i,r in enumerate(typing['runs'])],[65,80,115,110,125])
p('Distribution generation uses 1,000 fresh text windows / 18,808 intervals per seed. Gates: KS below 0.10, Wasserstein distance below 0.03 seconds, relative median error below 15%, improved marginal likelihood, and first/last 200-character window WPM drift below 25% on 2,100-character stress inputs. All three seeds pass.')
p('Fresh human pauses over one second occur in 1.73% of evaluated intervals; generated fractions are about 1.21%-1.26%. Rare long pauses remain underrepresented even though aggregate gates pass. The stable tempo bank reproduces population variation, not a specific person\'s identity.')
p('All printable ASCII characters and more than 10,000 characters in one call pass operating tests. Unicode, tab and newline are rejected explicitly rather than assigned unvalidated timing. This source is transcription data; unobserved scripts, IMEs and free-writing behavior require new data.',True)

page('Use, speed and operational checks')
p('From the project directory, activate .venv and import <b>InteractionModels</b> from <b>human_motion.runtime</b>. Load <b>artifacts/usable_models</b> once. The constructor checks checkpoint SHA-256 values before use. Fixed seeds reproduce schedules; omitting the seed produces another stochastic draw.')
table([['Call','Output'],['models.mouse((200,300), (900,650), screen_size=(1920,1080), seed=42)','N x 3: time seconds, X pixels, Y pixels'],['models.scroll(800, direction="down", seed=42)','N x 4: time seconds, page position, velocity, acceleration'],['models.typing("Hello, world!", seed=42)','One delay per character, first delay zero'],['models.typing_schedule("Hello", seed=42)','Character, delay and cumulative-time dataframe']],[295,200])
table([['Measured CPU operating check','Result'],['Mouse cases / scroll amounts',f"{runtime['mouse_cases']} / {runtime['scroll_cases']}"],['Mouse latency p50 / p95',f"{runtime['mouse_latency_ms']['p50']:.3f} / {runtime['mouse_latency_ms']['p95']:.3f} ms"],['Bundle load time',f"{runtime['load_ms']:.1f} ms"],['Peak whole-process memory',f"{runtime['peak_process_memory_MiB']:.1f} MiB"],['Precision / constraints','Exact endpoints and totals; positive time steps; finite values; screen bounds; monotone scroll; derivative consistency'],['Extra adversarial operating checks','Forced bounds fallback; 20/60/120/240/1000 Hz rendering; corrupted-checkpoint rejection']],[235,260])
p('Runtime measurements use time.perf_counter on this Mac with CPU inference. They cover the tested schedules, not arbitrary throughput or native playback timing. MPS was unavailable in the original training session; no GPU speed claim is made. The small selected models fit comfortably inside 32 GB RAM.')
p('The CLI writes CSV plus metadata: <b>python -m human_motion.generate mouse</b>, <b>scroll</b> or <b>typing</b>. Run each subcommand with --help for arguments. The delivered notebooks fit selected models, plot their behavior and label refits as candidates; saved historical results are never presented as a new independent evaluation of changed weights.')

page('Reproduction, artifacts and sources')
p('The three current notebooks are notebooks/01_mouse.ipynb, 02_scroll.ipynb and 03_typing.ipynb. They use the Human Motion (.venv) kernel. Original neural notebooks are preserved under notebooks/baselines. Install requirements.txt for training/inference and requirements-report.txt for PDF generation; environment-lock.txt records the local environment.')
table([['Artifact / command','Purpose'],['artifacts/usable_models/registry.json','Model family, checkpoint hashes, source attribution and evidence links'],['artifacts/pointing_v3/nested_rendered/results.json','Every mouse fold, inner choice and population metric'],['artifacts/research_v2/*fresh_results.json','Frozen scroll/typing evaluations; original failures retained separately'],['scripts/prepare_final_data.py','Verified cached-source preparation and fixed subject splits'],['scripts/nested_pointing_validation.py','Renderer-aware internal mouse validation'],['scripts/train_scroll_v3.py; train_tempo.py','Selected scrolling search and neural typing training'],['tests/verify_bundle.py; test_runtime_boundaries.py','Operating constraints, latency, stress and integrity checks'],['scripts/execute_final_notebooks.py','Execute all three actual Jupyter kernels'],['scripts/make_release_figures.py; make_usable_report.py','Regenerate measured figures and this PDF']],[270,225])
sub('Primary data and architecture references')
sources=[('ABCurves, Optima Manent, static v2.0.0','https://github.com/optima-manent/ABCurves'),('Eye of the Typer, Brown HCI / Papoutsaki et al., ETRA 2018','https://webgazer.cs.brown.edu/data/'),('136M Keystrokes, Dhakal et al., CHI 2018','https://userinterfaces.aalto.fi/136Mkeystrokes/'),('AdSERP, Latifzadeh, Gwizdka and Leiva','https://zenodo.org/records/15236546'),('Mouse Behavior Data, Chao Shen','https://figshare.com/articles/dataset/Mouse_Behavior_Data_for_Continuous_Authentication/5619328'),('Real NVP, Dinh, Sohl-Dickstein and Bengio','https://arxiv.org/abs/1605.08803')]
for title,url in sources: p(f'<link href="{url}" color="#17638c">{escape(title)}</link>',True)
p('ABCurves collection SHA-256: a5a4b5214f82503bbd1dedf250e1983d6b6dbf9a07ca10d20c7985f0603dbfa0. Source manifests preserve member-level evidence. This report describes measured behavior of the delivered implementation; it does not establish human indistinguishability or universal device compatibility.',True)

out=ROOT/'output/pdf/usable_models_report.pdf'; out.parent.mkdir(parents=True,exist_ok=True)
def footer(canvas,doc):
 canvas.saveState(); canvas.setStrokeColor(colors.HexColor('#c7d4de')); canvas.line(50,42,545,42)
 canvas.setFont('Helvetica',8); canvas.setFillColor(colors.HexColor('#607085')); canvas.drawString(50,28,'Human interaction models | measured research report | 24 Nov 2026'); canvas.drawRightString(545,28,str(doc.page)); canvas.restoreState()
doc=SimpleDocTemplate(str(out),pagesize=(595.28,841.89),rightMargin=50,leftMargin=50,topMargin=45,bottomMargin=57,title='Generative human interaction models: training and results',author='Generative Human Interaction research workspace')
doc.build(story,onFirstPage=footer,onLaterPages=footer)
out.with_suffix('.sha256').write_text(hashlib.sha256(out.read_bytes()).hexdigest()+'  '+out.name+'\n')
print(out)
