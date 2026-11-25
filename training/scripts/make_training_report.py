"""Build the measured training report. Run only after train_all.py completes."""
from pathlib import Path
import json,math,datetime,html
from reportlab.platypus import SimpleDocTemplate,Paragraph,Spacer,Table,TableStyle,Image,PageBreak,KeepTogether
from reportlab.lib.styles import getSampleStyleSheet,ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.utils import ImageReader
ROOT=Path(__file__).resolve().parents[1]; RUN=ROOT/'artifacts/full_training'
D=json.loads((RUN/'results.json').read_text()); assert D.get('status')=='completed',D.get('status')
OUT=ROOT/'output/pdf/training_report.pdf'; OUT.parent.mkdir(parents=True,exist_ok=True)
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name='ReportTitle',fontName='Helvetica-Bold',fontSize=27,leading=31,textColor=colors.HexColor('#173149'),spaceAfter=18))
styles.add(ParagraphStyle(name='Deck',fontSize=12,leading=17,textColor=colors.HexColor('#43596c'),spaceAfter=14))
styles['BodyText'].fontSize=9.5; styles['BodyText'].leading=14; styles['BodyText'].spaceAfter=9
styles['Heading1'].fontSize=19; styles['Heading1'].leading=23; styles['Heading1'].textColor=colors.HexColor('#173149'); styles['Heading1'].spaceAfter=14
styles['Heading2'].fontSize=12; styles['Heading2'].leading=16; styles['Heading2'].spaceBefore=12
styles.add(ParagraphStyle(name='SmallCell',fontSize=8,leading=11,spaceAfter=0))
styles.add(ParagraphStyle(name='CaptionText',fontSize=8,leading=11,textColor=colors.HexColor('#526575'),spaceAfter=12))
story=[]
def p(s,style='BodyText'): story.append(Paragraph(s,styles[style]))
def heading(s): p(s,'Heading1')
def sub(s): p(s,'Heading2')
def page(): story.append(PageBreak())
def table(headers,rows,widths=None):
    cells=[[Paragraph(html.escape(str(v)),styles['SmallCell']) for v in row] for row in [headers]+rows]
    t=Table(cells,colWidths=widths,repeatRows=1,hAlign='LEFT'); t.setStyle(TableStyle([
        ('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e8eff5')),('VALIGN',(0,0),(-1,-1),'TOP'),
        ('LINEBELOW',(0,0),(-1,0),.7,colors.HexColor('#94a8b8')),('BOTTOMPADDING',(0,0),(-1,-1),7),('TOPPADDING',(0,0),(-1,-1),7),
        ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.white,colors.HexColor('#f5f7fa')]),('LEFTPADDING',(0,0),(-1,-1),7)])); story.append(t); story.append(Spacer(1,10))
def picture(name,maxh=210):
    path=RUN/name; w,h=ImageReader(str(path)).getSize(); scale=min(499/w,maxh/h); story.append(Image(str(path),width=w*scale,height=h*scale)); story.append(Spacer(1,5))
def fmt(x):
    if isinstance(x,bool): return 'Passed' if x else 'FAILED'
    if isinstance(x,int): return f'{x:,}'
    return f'{x:.4g}'
def qs(vals): return ' / '.join(fmt(v) for v in vals)
def metric_table(m):
    rows=[]
    for name,v in m['metrics'].items():
        if 'wasserstein' not in v: continue
        rows.append([name.replace('_',' '),fmt(v['wasserstein']),fmt(v['bootstrap_wasserstein']),fmt(v['KS_statistic'])])
    table(['Feature','Generated W1','Baseline W1','KS statistic'],rows,[220,92,92,95])
def quantile_table(m):
    rows=[]
    for name,v in m['metrics'].items():
        if 'wasserstein' not in v: continue
        rows.append([name.replace('_',' '),qs(v['real_q10_q50_q90']),qs(v['generated_q10_q50_q90'])])
    table(['Feature','Real: 10th / 50th / 90th','Generated: 10th / 50th / 90th'],rows,[185,157,157])
def verdict(m):
    metrics=[v for v in m['metrics'].values() if 'wasserstein' in v]
    wins=sum(v['wasserstein']<v['bootstrap_wasserstein'] for v in metrics)
    return f'The generator has a lower distribution distance than its training-data baseline on {wins} of {len(metrics)} measured features. This is a descriptive comparison from one training seed, not statistical proof of superiority.'

p('Generative interaction<br/>training report','ReportTitle')
p('Mouse paths, page scrolling and typing delays','Deck')
p(f"Run completed {html.escape(D['finished_utc'])}. All results below are measured from this full run; earlier two-epoch smoke tests are excluded.")
rows=[]
for kind,m in D['models'].items():
 rows.append([kind.capitalize(),f"{m['parameters']:,}",m['epochs_completed'],m['best_epoch'],fmt(m['best_validation_loss']),f"{m['seconds']/60:.2f} min"])
table(['Model','Parameters','Epochs','Selected epoch','Validation loss','Elapsed*'],rows,[73,75,57,75,110,109])
p('*Elapsed includes model-specific preprocessing, training and evaluation. The typing-data download overlaps motion training. Loss scales differ across tasks and should not be compared between models.','CaptionText')
sub('What completed')
p('All three models were trained on human-recorded events, using separate training, validation and test participants. The selected checkpoints, epoch histories, split manifests, generated examples and machine-readable evaluation results are saved alongside this report.')
p(f"Runtime: PyTorch {D['torch']}; {D['device'].upper()}; {D['threads']} CPU threads; float32. This process could not access MPS. These timings therefore do not benchmark your M2 Max GPU.")
sub('Results in context')
for kind,m in D['models'].items(): p(f"<b>{kind.capitalize()}:</b> {verdict(m)}")
p('Passing exact-endpoint, positive-time and finite-value checks establishes output validity. It does not establish that movement looks human or that a detector cannot distinguish it.')
page(); heading('Data and experimental protocol')
table(['Task','Source and usable data','Participant split (train / val / test)'],[
 ['Mouse',f"AdSERP: {D['models']['mouse']['data_stats']['trials']:,} trials; {sum(D['models']['mouse']['split_samples']):,} usable bouts",' / '.join(map(str,D['models']['mouse']['split_participants']))],
 ['Scroll',f"AdSERP: {sum(D['models']['scroll']['split_samples']):,} usable bouts",' / '.join(map(str,D['models']['scroll']['split_participants']))],
 ['Typing',f"Aalto: {D['models']['typing']['downloaded_participants']:,} downloaded people; {D['models']['typing']['data_stats']['windows']:,} windows",' / '.join(map(str,D['models']['typing']['split_participants']))]
],[68,292,139])
sub('Leakage controls')
p('Seed 42 assigns participants approximately 80% / 10% / 10%. Every session and derived bout from a participant stays in one split. Motion feature means and standard deviations are fitted only on training examples. Validation selects checkpoints; test data is used afterward for reported evaluation. No hyperparameter search was conducted against these test scores.')
sub('Mouse preprocessing')
p('Evtrack records document-relative mouse coordinates and page offsets in scroll events. Forward-filled scroll offsets are subtracted to obtain viewport coordinates. Duplicate timestamps are removed; gaps greater than 180 ms define bouts. Bouts require at least five events, duration 0.06-5 s and endpoint distance 20-2,000 px. Each path is interpolated to 64 normalized-time samples and rotated/scaled into its endpoint frame. Intended target identities and widths are unavailable.')
sub('Scroll preprocessing')
p('Only scroll events are used. Their positions represent rendered page displacement; wheel event positions are cursor coordinates, not raw wheel magnitudes. Gaps over 250 ms and direction changes separate monotone bouts. Accepted duration is 0.06-5 s; total magnitude 10-6,000 CSS px; at least five events. Each profile is interpolated to 64 time samples and represented with centered log increments plus log duration. Tiny positive increments replace exact zeros.')
sub('Typing preprocessing')
p(f"The official Aalto archive was sampled deterministically for 1,000 participants using seed 42 and fetched by HTTP ranges. Each downloaded member was checked against ZIP size and CRC; SHA-256 values are in the download manifest. The parser found {D['models']['typing']['data_stats']['sessions']:,} sessions. Printable ASCII consecutive-key intervals from 5 ms to 10 s are retained. Control events, corrections and invalid intervals break sequences; {D['models']['typing']['data_stats']['rejected_intervals']:,} intervals were rejected. Windows contain 5-96 intervals. No synthetic timestamps were added.")
p(f"Of the 1,000 downloaded participants, {D['models']['typing']['participants']} contributed usable windows; the remaining {1000-D['models']['typing']['participants']} had none under this character, interval and window-length policy. Participant counts above refer to usable examples, not every downloaded file.")
page(); heading('Mouse model: training and samples')
m=D['models']['mouse']
p('The conditional VAE learns 62 interior XY residuals relative to a straight endpoint bridge, plus log duration. Conditions are log distance and direction cosine/sine. Gaussian latent size 16; encoder and decoder each have two 256-unit SiLU hidden layers. Restoring the endpoint frame guarantees the requested start and destination, while interior residuals permit curvature, overshoot and corrections.')
p('AdamW, learning rate 0.0003, weight decay 0.0001, batch 128, gradient norm clipped to 1. Reconstruction is mean squared error in train-standardized feature space. KL is averaged over latent dimensions and weighted up to 0.02 over 15 epochs. Model selection begins after warmup; patience is 12 epochs, with a maximum of 60. Validation uses sampled latent noise, so individual scores contain Monte Carlo noise.')
p(f"Completed {m['epochs_completed']} epochs; selected epoch {m['best_epoch']}, validation objective {m['best_validation_loss']:.6f}. Samples (train / validation / test): {' / '.join(f'{v:,}' for v in m['split_samples'])}. Endpoint and timestamp checks: {fmt(m['invariants_passed'])}.")
picture('mouse_training.png',160)
picture('mouse_samples.png',245)
p('Same start (200, 300), destination (900, 650); 12 prior samples. This shows stochastic geometry, not reconstruction of a test path. Broad wobble and corrections can be represented; 64-point interpolation removes fine sensor tremor.','CaptionText')
page(); heading('Mouse model: held-out results')
p('One prior sample is drawn for each held-out endpoint condition. The baseline samples a training trajectory among the 20 nearest conditions after condition normalization; its shape is applied to the test distance. Both outputs use the same requested displacement, so units are comparable. No best-of-many matching is used.')
metric_table(m); quantile_table(m); picture('mouse_distributions.png',155)
p('W1 is the one-dimensional Wasserstein distance: lower is better, in the feature units. Path-length and lateral-deviation ratios are dimensionless; speed is px/s; acceleration is px/s^2. KS is the maximum empirical CDF difference (0 is best). Distribution plots stop at the larger real/generated 99th percentile, while tables use all evaluated values.','CaptionText')
p(verdict(m))
p('Peak acceleration is measured from finite differences of resampled coordinates. It is sensitive to smoothing and does not establish physical hand acceleration. Endpoint geometry alone cannot model target width, intention, screen boundaries or visual context. Further evaluation should include blinded human judgment and device-matched traces.')
page(); heading('Scroll model: training and samples')
m=D['models']['scroll']
p('The conditional VAE generates 63 centered log displacement increments plus log duration. It uses the same 16-dimensional Gaussian latent and two 256-unit hidden layers per network as the mouse model. Conditions are log requested magnitude and sign. Softmax converts generated increments to positive fractions, guaranteeing a monotone profile with the exact requested total.')
p('Training uses the same optimizer, batch size, loss weighting, warmup and checkpoint-selection protocol as the mouse model. Generation is a single decoder pass. Positions are differentiated to obtain visible scrolling velocity and acceleration. The duration guard is 0.06-5 s, consistent with preprocessing support.')
p(f"Completed {m['epochs_completed']} epochs; selected epoch {m['best_epoch']}, validation objective {m['best_validation_loss']:.6f}. Samples (train / validation / test): {' / '.join(f'{v:,}' for v in m['split_samples'])}. Total-distance, monotonicity and positive-time checks: {fmt(m['invariants_passed'])}.")
picture('scroll_training.png',170); picture('scroll_samples.png',180)
p('Twelve generated profiles for +800 CSS px (down). Positive velocity is downward. Acceleration is a numerical derivative, not a separate independently generated signal. Finite differences can exaggerate transitions.','CaptionText')
sub('Interpretation boundary')
p('These are page-motion profiles, including browser smoothing and possibly inertia. They are not calibrated wheel events, notch counts or macOS trackpad commands. Feeding these values into an OS wheel API can produce different visible motion. Device-specific input generation needs raw delta and device labels collected on the target setup.')
page(); heading('Scroll model: held-out results')
p('The baseline uses a training profile from the 20 nearest normalized magnitude/sign conditions. Generated and baseline profiles are both evaluated at each held-out requested magnitude. A lower feature-distance value means the corresponding aggregate distribution more closely resembles the held-out sample.')
metric_table(m); quantile_table(m); picture('scroll_distributions.png',185)
p(verdict(m))
p('Units: duration in seconds, peak speed in px/s, peak acceleration in px/s^2. Scroll evaluation uses interval increments divided by time step and their differences; example charts use numpy gradients on cumulative position. These derivative conventions differ slightly at boundaries. All feature comparisons use the same convention for real, generated and baseline data.')
sub('What this evaluation does not establish')
p('Monotonicity is imposed by representation. It excludes pauses with exactly zero movement and within-bout direction reversals; separate bouts can be composed, but a learned multi-bout policy was not trained. The corpus does not reliably identify wheel versus trackpad hardware. No inference latency benchmark, physical-device calibration or cross-OS generalization study was run.')
page(); heading('Typing model: training and likelihood')
m=D['models']['typing']; ll=m['metrics']['likelihood']; fr=m['metrics']['free_running']
p('The timing model uses 32-dimensional printable-ASCII embeddings for previous/current character pairs, plus the previous log interval. A two-layer GRU with hidden size 128 predicts a five-component Gaussian mixture in log-delay space. Exponentiation creates a positive lognormal mixture. Recurrence links adjacent timings; text-pair conditioning captures local character effects.')
p('AdamW, learning rate 0.0005, batch 64, default weight decay 0.01, float32, gradient norm clipped to 1, 15 epochs. Teacher forcing supplies the observed previous interval during training and likelihood evaluation. The first previous interval in each window is initialized to 150 ms. Minimum predicted log-space scale is 0.05. Best validation negative log likelihood selects the checkpoint.')
p(f"Completed {m['epochs_completed']} epochs; selected epoch {m['best_epoch']}; validation NLL {m['best_validation_loss']:.6f}. Windows (train / validation / test): {' / '.join(f'{v:,}' for v in m['split_samples'])}.")
picture('typing_training.png',175)
table(['Held-out likelihood metric','Measured value'],[
 ['GRU mixture NLL in log seconds',f"{ll['test_NLL_log_seconds']:.6f}"],['Single-lognormal baseline NLL',f"{ll['single_lognormal_baseline_NLL']:.6f}"],['Test intervals',f"{ll['test_intervals']:,}"],['GRU NLL in seconds',f"{ll['test_NLL_log_seconds']+ll['mean_log_interval']:.6f}"],['Baseline NLL in seconds',f"{ll['single_lognormal_baseline_NLL']+ll['mean_log_interval']:.6f}"]],[335,164])
p('The baseline is fitted on all training log intervals. Lower NLL is better. Continuous density NLL can be negative. Log-space and seconds-space NLL differ by the mean log interval (the change-of-variables Jacobian). Likelihood is conditioned on observed history; it does not alone evaluate free-running rhythm.')
page(); heading('Typing model: free-running results')
p(f"The model generated new timing sequences for {fr['sampled_test_windows']} random held-out text windows ({fr['intervals']:,} intervals). After the initial prior, each predicted interval conditions the next one. Exact same text is used for real/generated comparison, and no generated sequence is selected for matching. Delays are guarded to 5 ms-10 s.")
metric_table(m); quantile_table(m)
table(['Diagnostic','Real','Generated'],[
 ['Adjacent interval correlation',fmt(fr['lag1_real']),fmt(fr['lag1_generated'])],['Fraction of intervals over 1 second',fmt(fr['pause_over_1s_real']),fmt(fr['pause_over_1s_generated'])],['WPM proxy: 10th / 50th / 90th',qs(fr['WPM_q10_q50_q90_real']),qs(fr['WPM_q10_q50_q90_generated'])]
],[225,137,137])
picture('typing_distributions.png',165); picture('typing_samples.png',140)
p('Here baseline W1 compares real intervals to samples from the single training-fitted lognormal; it is not the motion bootstrap. The WPM proxy uses 12 times interval count divided by total interval seconds (5 characters per word), excluding initial response latency. Correlation is pooled over within-window adjacent pairs.','CaptionText')
page(); heading('Conclusions, limitations and next work')
for kind,m in D['models'].items():
 sub(kind.capitalize()); p(verdict(m))
 if kind=='typing':
  ll=m['metrics']['likelihood']; better=ll['test_NLL_log_seconds']<ll['single_lognormal_baseline_NLL']
  p(f"On teacher-forced test likelihood, the GRU mixture {'improves on' if better else 'does not improve on'} the single-lognormal baseline. Free-running interval, pause and correlation diagnostics above are needed to detect exposure bias or style drift. The first key delay is caller-specified, and key release durations are not generated.")
p('This is a first full training run, not a claim of production-level human realism. Only one seed and one participant split were tested. No confidence intervals, blinded ratings, perceptual similarity study or authentication-detector evaluation were performed. Summary feature distances can hide implausible individual paths or timing sequences. Disjoint participants reduce leakage but do not eliminate corpus, task, language or hardware bias.')
sub('Observed mouse and scroll shortcomings')
p('The first-run motion VAEs underperform the empirical conditional bootstrap on every feature measured here. Mouse paths are too circuitous and show excessive lateral deviation; generated scrolling is slower in peak speed and has lower peak acceleration than held-out data. Falling reconstruction loss therefore did not translate into strong prior-sample quality. These checkpoints should be treated as experimental baselines. Inspect prior/posterior mismatch and validation-only diagnostics before increasing capacity or changing the loss.')
sub('Recommended next experiments')
p('1. Compare visual samples and all metrics with the empirical training-data baselines before deployment. A learned model should justify its added complexity.<br/>2. Collect consented target-device data: actual intended mouse target and width; raw scroll deltas, units, device identity and rendered offsets; keyboard layout and keydown/keyup times.<br/>3. Evaluate on a second device-matched held-out corpus and run multiple seeds. Add participant-bootstrap uncertainty intervals.<br/>4. If validation supports it, tune the VAE KL weight/latent size and inspect prior/posterior mismatch; add session-level typing style to stabilize long sequences. Keep future test data untouched during tuning.')
sub('Scope and rights')
p('AdSERP is CC BY 4.0 according to its Zenodo record metadata. Aalto allows research and non-commercial use with attribution; preserve the source readme. Typing traces were recorded during transcription, which does not represent composing unfamiliar text or reasoning pauses. The paper reports roughly 10-15 ms timing precision, so submillisecond interpretations are unsupported.')
page(); heading('Reproducibility and references')
sub('Saved run artifacts')
p('Run directory: artifacts/full_training/<br/>Checkpoints: mouse_cvae.pt, scroll_cvae.pt, typing_mdn.pt<br/>Metrics: results.json; model_history.csv; model_test_features.npz (motion)<br/>Splits: mouse_split.json, scroll_split.json, typing_split.json<br/>Data integrity: typing_download_manifest.json<br/>Visuals: model_training.png, model_distributions.png and model_samples.png<br/>Generated examples: mouse_sample_00.csv through _11.csv; scroll_sample_00.csv through _11.csv; typing_sample.csv<br/>Process log: artifacts/full_training.log<br/>Software versions: environment-lock.txt')
p('Reproduce with .venv/bin/python -u scripts/train_all.py, then .venv/bin/python scripts/make_training_report.py. Training will reuse downloaded participant files after CRC validation. Re-running replaces this run directory\'s model outputs; archive the current directory first if comparing experiments. Training seeds are fixed, but exact reproducibility across PyTorch releases/devices is not guaranteed.')
p(f"Typing preparation initially failed on literal quotes, invalid UTF-8 bytes and unescaped tabs in source text. The parser now reads IDs from the left and the five event fields from the right, avoiding free-text columns. Undecodable bytes become replacement characters; replacements in LETTER fail the ASCII filter. There were {D['models']['typing']['data_stats'].get('source_replacement_characters',0):,} replacement characters and {D['models']['typing']['data_stats'].get('malformed_source_lines',0):,} malformed source lines (which break sequences). A focused parser regression test passed. Typing resumed with verified participants and seed 42; completed motion checkpoints were reused. The log retains failures and recovery. An uninterrupted run may differ in typing initialization because resuming resets the random generator.")
sub('Inference')
p('Load motion with MotionGenerator.load(checkpoint). Call mouse(start, end, n=...) or scroll(signed_amount, n=...). Load the typing state/config into TypingMDN and call generate_typing(net, text). These functions return numeric schedules and do not execute OS input. See the three notebooks for code examples.')
sub('Dataset sources')
p('Latifzadeh, K., Gwizdka, J. and Leiva, L. A. (2025). A Versatile Dataset of Mouse and Eye Movements on Search Engine Results Pages. SIGIR. DOI: 10.1145/3726302.3730325.<br/><link href="https://zenodo.org/records/15236546" color="#245986">zenodo.org/records/15236546</link><br/><link href="https://github.com/kayhan-latifzadeh/AdSERP" color="#245986">github.com/kayhan-latifzadeh/AdSERP</link>')
p('Dhakal, V., Feit, A. M., Kristensson, P. O. and Oulasvirta, A. (2018). Observations on Typing from 136 Million Keystrokes. CHI. DOI: 10.1145/3173574.3174220.<br/><link href="https://userinterfaces.aalto.fi/136Mkeystrokes/" color="#245986">userinterfaces.aalto.fi/136Mkeystrokes/</link>')
p('Coordinate convention was verified against evtrack source: github.com/luileito/evtrack, js/src/trackui.js (mouse page coordinates and scroll offsets). Architecture and hyperparameters are engineering choices for this project, not reproduced published baselines. Online source verification was performed during dataset research on November 24, 2026.')

def footer(canvas,doc):
 canvas.setStrokeColor(colors.HexColor('#d4dfe7')); canvas.line(48,42,547,42); canvas.setFont('Helvetica',8); canvas.setFillColor(colors.HexColor('#526575')); canvas.drawString(48,29,'GENERATIVE HUMAN INTERACTION  |  MEASURED TRAINING RUN'); canvas.drawRightString(547,29,str(doc.page))
doc=SimpleDocTemplate(str(OUT),pagesize=(595,842),rightMargin=48,leftMargin=48,topMargin=45,bottomMargin=56,title='Generative Interaction Training Report',author='Generative Human Interaction project')
doc.build(story,onFirstPage=footer,onLaterPages=footer)
print(OUT)
