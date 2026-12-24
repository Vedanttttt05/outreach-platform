/**
 * Ordinary words that websites like to write with a capital: "Digital Shelf Analytics for Brands". In an email they go in small
 * letters (services/sentenceCase.ts). A word that isn't here keeps its capital, since it may be a name.
 *
 * Left out on purpose: names, places, and words that are a product's name too ("Windows", "Excel", "Spark", "Express"). Add an
 * ordinary word you miss, in small letters.
 */
const WORDS = `
about above absolute academic academics academy accelerate accelerated accelerating acceleration accelerator accelerators accept access
accessibility accessible accessories account accountability accountant accountants accounting accounts accreditation accredited accuracy
accurate achieve achievement achievements acquire acquiring acquisition acquisitions across act action actionable activate activation
activations active activities activity actually ad adapt adaptability adaptable adaptive add added additional address addressing admin
administration administrator admission admissions adopt adoption ads advance advanced advancement advances advancing advantage advantages
advertise advertisement advertisements advertisers advertising advice advise advisor advisors advisory aerial aerospace aesthetic affiliate
affordable after age agencies agency agent agentic agents aggregation aggregator agile agility agreement agreements agri agricultural
agriculture ahead air aircraft airline airlines airport airports alarm alarms alert alerts algorithm algorithmic align aligned aligning
alignment all alliances along already also alternative alternatives alumni always amazing amenities among an analyse analysis analysts
analytical analytics analyze analyzing and animated animation animations annotation announcement announcements annual anomaly answer
answering answers anti antivirus any anytime anywhere apart apartment apartments app apparel appeal appliance appliances applicant
application applications applied apply applying appointment appointments appraisal approach approval approvals approve approved apps
architect architecting architects architectural architecture archive archives are area areas arena arm around art article articles
artificial artist artists as ask asked assembled assembly assess assessment assessments asset assets assign assignment assist assistance
assistant assistants assisted associate associates association associations assurance assured astrology at attack attendance attention
attract attribution auction auctions audience audiences audio audit audited auditing auditor audits augmentation augmented auth
authentication authorised authorities authority authorization authorized auto automate automated automatic automatically automating
automation automations automobile automobiles automotive autonomous autonomy autopilot availability available average aviation award awarded
awards awareness awesome ayurveda ayurvedic back backed backend background backlink backlinks backup backups bag bakeries bakery balance
balancing bandwidth bank banking banks banner banners bar barcode bare barrier barriers bars base based baseline basic basics batch batches
batteries battery battle be bearings beat beautiful beauty because become before begin beginner behavioral behaviour behind being believe
bench benchmark benchmarking benefit benefits bespoke best beta better between beverage beverages beyond bid bidding big bike bikes bill
billboards billing billion bills bio biometric biometrics biotech bit black blazing blending block blockchain blocks blog blogs blue
blueprint board boards body boiler boilers bolt bolts bonus booked booking bookings bookkeeping books boost boosting boosts born both bots
boutique box boxes brain branch branches brand branded branding brands breach break breakdown breaking breakthrough bridge bridges bridging
brief bright brilliance brilliant bring bringing broadband broadcast broadcasts brochure brochures broken broker brokerage brokers broking
browse browser buddy budget budgeting build builder builders building buildings builds built bulk bundle bus buses business businesses busy
but button buttons buy buyer buyers buying buzz by cab cabinet cable cables cabling cabs cafe cafes calculate calculator calculators
calendar calibration call callback calling calls camera cameras campaign campaigns campus campuses can candidate candidates canvas
capabilities capability capacity capital captioning captions capture capturing car carbon card cards care career cargo carrier carriers cars
cart case cases cash cashback casting castings casual casualty catalog catalogs catalogue catalogues catalyst catch categories category
caterers catering cause ceiling cell cement center centers central centralized centre centres centric certificate certificates certification
certifications certified chain challenge challenges champions change changing channel channels chapter character characteristics charge
chargers charges charging charities charity chart charts chat chatbot chatbots cheap check checking checklist checklists checkout checks
chemical chemicals children chip choice choose choosing church churches cinema cinemas circuit circular cities citizen city civil claim
claims clarity class classes classic classification classroom classrooms clean cleaner cleaning clear click clicks client clientele clients
climate clinic clinical clinicians clinics close closed closing closure clothing cloud clouds club cluster coach coaches coaching coatings
code codes coding coffee cognitive cold collaborate collaboration collaborations collaborative collateral collect collection collections
college colleges color colour column combine combined combining come coming command comment comments commerce commercial commission
commissioning commitment commitments committed commodities commodity common communicate communication communications communities community
compact companies companion company compare comparison comparisons compatibility compatible compensation competencies competency competition
competitive competitor complaint complaints complete completed complex complexity compliance compliances compliant component components
composable compound comprehensive compressors compute computer computers computing concept concepts concrete condition conditions conduct
conference conferences conferencing confidence confidential confidentiality configurable configuration configure confirm connect connected
connecting connection connections connectivity connector connectors consent consistent console consolidate construction consult consultancy
consultant consultants consultation consultations consulting consumer consumers contactless contacts container containers content contents
context contextual continents continue continuity continuous contract contracting contractor contractors contracts control controller
controllers controls conversation conversational conversations conversion conversions convert converting conveyor conveyors cookie cookies
cool cooling coordinate coordination copilot copilots copper copy copywriting core corner corporate corporates corporation cost costing
costs counselling count counter counters counting countries country coupons courier course courses court cover coverage covered coworking
cracked craft crafted crafting crane cranes create created creating creation creations creative creatives creativity creator creators
credentials credit credits crew crime criteria critical crop crore cross crypto cryptocurrency crystal cultural culture curated currency
current currently curriculum custom customer customers customisation customise customised customizable customization customizations
customize customized customs cut cutting cyber cybersecurity cycle daily dairy dark dashboard dashboards data database databases datacenter
datasets date dating day days deal dealer dealers dealership deals debit debt debugging decade decades decentralized decide decision
decisions deck dedicated deep default defect defence defend defense define defined defining definition degree delight deliver delivered
delivering delivers delivery demand demo demos density dental dentist dentistry dentists department departments deploy deployed deployment
deployments deposit deposits depreciation depth derivatives dermatology describe description design designed designer designers designing
designs desk desks desktop desktops destination destinations detail detailed details detect detection develop developed developer developers
developing development developments device devices diagnosis diagnostic diagnostics dialer diamond diamonds die dies difference different
differentiators digital digitalization digitally digitization digitize diligence dimension dining direct direction directions directory
disaster discount discover discovery discuss discussion disk dispatch display displays distance distribute distributed distribution
distributor distributors district dive diverse diversity division divisions docs doctor doctors document documentation documented documents
does doing dollar domain domains domestic dominance dominate done door doors doorstep dot double down download downloads downtime draft
drafting drag draw drawing drawings dreams drive driven driver drivers drives driving drone drones drop drug dry dual due duplicate duration
during dust duty dynamic each early earn earning earnings ease easily easy eco ecommerce economic economical economics economy ecosystem
ecosystems edge edit editing edition editor editorial education educational educators effective effects efficiency efficient efficiently
effortless effortlessly eight electric electrical electricity electronic electronics elegance elevate elevated elevating eligibility
eliminate elite email emails embark embed embedded embrace embracing emergency emerging emotional employee employees employer employers
employment empower empowered empowering empowerment enable enabled enablement enabling encrypted encryption end endless endpoint endpoints
energy enforcement engage engagement engagements engaging engine engineer engineered engineering engineers engines enhance enhanced
enhancement enhancements enhancing enjoy enquiries enquiry enrich enrollment ensure ensuring enter enterprise enterprises entertainment
entire entity entrance entrepreneur entrepreneurs entrepreneurship entry environment environmental environments envision equal equip
equipment equity era error essential essentials establish established establishment estate estimate estimated estimation ethical ethics
evaluate evaluation even event events ever every everyday everyone everything everywhere evidence evolution evolve exam examination example
examples exams excellence excellent exceptional exchange exchanges exclusive execute execution executive executives exhibition exhibitions
existing exit expand expansion expected expense expenses experience experienced experiences experiential experiments expert expertise
experts exploring export exporter exporters exports exposure extend extended extension extensions extensive external extra extract
extraction eye fabrication face facial facilities facility facing factor factories factory facts faculty fair fake fall family fans fantasy
farm farmer farmers farming farms fashion fast fasteners faster fastest favorite feasibility feature featured features fee feed feedback
feeds feel fees feet fertility fertilizers festival festivals festive few fewer fiber field fighting figures file files filing filings fill
filling film films filter filters final finally finance financial financials financing find finding fine finger fingerprint finished fintech
fire firewall firewalls firm firms firmware first fit fitness five fix fixed fixing fixtures flagship flash flat fleet fleets flexibility
flexible flight flights floor florist florists flow fluid fly flyers focus focused folder follow followers food football footprint for force
forecast forecasting foreign forensic forensics forever forex forget forging forgings form formal format formation formatting formerly forms
forums forward forwarding found foundation foundational foundations founded founder founders four fragmented frame frames framework
frameworks franchise fraud free freedom freelance freelancer freelancers freight frequency frequently fresh freshers friendly from front
frontend frontier frontline fuel fulfillment fulfilment full fully fun function functional functions fund fundamentals funded funding funds
funnel funnels furniture further future futures futuristic gadget gadgets gain gallery game games gamification gaming gap garment garments
gas gate gates gateway gateways gathering gear gears general generate generated generation generative generator generic genuine geo
geospatial get getting gift gifting gifts give giving glance glass glimpse global globally globe goal goals gold good goods got govern
governance governed government grab grade grading graduate graduates grand graph graphic graphics graphs greater green grid groceries
grocery ground group groups grow growing growth guarantee guaranteed guard guardrails guest guests guidance guide guided guidelines guides
guiding gym gyms hacking hair hand handheld handle handling handoff hands happy hard hardening hardware harness harnessing hassle have
having head heading headless headquartered headquarters heads health healthcare hear heart heat heating heavy heights hello help helpdesk
helped helping helps hence here heritage hero hidden high higher highest highlight highlights highly hire hired hiring historical history
hit hoardings holiday holidays home homeopathy homepage homes homestay homestays honest honesty hope horizon horoscope hospital hospitality
hospitals host hosted hostel hostels hosting hotel hotels hour hours house household houses housing how however hub hubs human hybrid
hydraulic hydraulics hygiene hyper id idea ideal ideas ideate ideation identification identify identity ignite illustration illustrations
illustrative image imagery images imagine imaging immersive impact impactful implement implementation implementations implementing import
important importer importers improve improved improvement improving in inbound inbox inbuilt incentives inch incident incidents included
includes including inclusion inclusive income incorporated incorporation increase increased incredible independent index indexing individual
individuals indoor industrial industries industry inference infinite influencer influencers info information informative infrastructure
ingredients initiative initiatives injection innovate innovating innovation innovations innovative innovators input inquiry inside insight
insightful insights insolvency inspection inspections inspiration inspire inspired inspiring install installation installations installed
instant instantly instead institute institutes institution institutional institutions instructor instructors instrument instruments
insurance insurer insurers intake integrate integrated integrating integration integrations integrator integrators integrity intellectual
intelligence intelligent intent interaction interactions interactive interest interested interface interfaces interior interiors internal
international internet internship internships interoperability interview interviews into intranet intro introduction intrusion intuitive
inventory inverter inverters invest investigation investing investment investments investor investors invisible invite invoice invoices
invoicing is isolation issue issues item items its jeweller jewellers jewellery jewelry jigs job jobs join joining joint journal journey
journeys jump junior just keep keeping key keyboard keyboards keys keyword keywords kickstart kids kiosk kiosks kit kitchen kitchens kits
know knowledge lab label labeling labels labor laboratories laboratory labour labs lakehouse lakh lakhs land landing landlords landscape
landscaping language languages laptop laptops large largest laser last late latest launch launched launches launching law laws lawyers layer
layout lead leader leaders leadership leading leads leak leakage lean leap learn learners learning lease leasing leather leave led ledger
legacy legal leisure lender lenders lending length lens less lessons let lets letter letters level leverage leveraging libraries library
licence license licensed licenses licensing life lifecycle lifestyle lifetime lift light lighting lightning lights lightweight like likes
limit limited limitless line lines link linked links liquid liquidity list listed listen listening listing listings lists litigation live
lives living load loading loan loans local locality localization locate located location locations lock locks log logging logic login
logistics logo logos long look looking loop loss lost love loved low lower lowest loyalty luxury machine machinery machines machining made
magazine magazines magic mail main maintain maintenance major make maker makers makes making malware man manage managed management manager
managers managing mandate manpower manual manufactured manufacturer manufacturers manufacturing many map mapping maps margin marine mark
market marketers marketing marketplace marketplaces markets marking markup mass master mastering masters mastery match matching material
materials maternity matrimonial matrimony matrix matter matters maturity maximise maximize maximum me meals mean measurable measure
measurement measuring mechanical media medical medicine medicines medium meet meeting meetings meets member members membership memberships
memories memory men mentor mentoring mentors mentorship menu merchandising merchant merchants merge mergers message messages messaging metal
metals meter metering meters methodology methods metrics micro microservices mid middleware migrate migration migrations mile milestone
milestones million millions min mind minds minimize minimum mining ministries ministry minutes miss missed mission mix mixed mobile mobiles
mobility mock mode model modeling modelling models moderation modern modernisation modernise modernization modernize modified modular module
modules monetization monetize money monitor monitoring monitors month monthly months more mortgage most motherboard motion motor motors
motto mould moulding moulds mouse move moves movie movies moving multi multilingual multimedia multimodal multiple municipal municipality
music mutual name named naming nation national nationwide native natural nature navigate navigating navigation near nearest need needed
needs net network networking networks neural never newly news newsletter newsletters next ngos nice niche night nine nobody nodes non none
nonprofit nonprofits not note notes nothing notice notices notification notifications now number numbers nurses nurturing nutrition nuts
object objective observability of off offer offered offering offerings offers office officers offices official offline offset offshore oil
old omni omnichannel on onboard onboarding once oncology ongoing online only onsite open opening openings operate operating operation
operational operations operator operators opinion opportunities opportunity ops opt optic optical opticians optimal optimisation optimised
optimization optimize optimized optimizing option options or orchestrate orchestration order ordering orders organic organisation
organisations organization organizations oriented origin original origination other others out outbound outcome outcomes outdoor outlets
output outreach outsource outsourced outsourcing outstanding over overall overseas overview own owner owners ownership pack package packaged
packages packaging packed packing packs page pages paid paints pan panchayat panel panels paper paperless papers paperwork parcel parent
parents parking part partner partnering partners partnership partnerships parts party pass passenger passion passionate passive password
past patch patent patents path pathology patient patients pattern patterns pause pay payable payment payments payout payouts payroll
payslips peer pen pending penetration people per perfect perfection performance perimeter peripherals perks permanent person personal
personalised personality personalization personalize personalized personnel perspectives pesticides pharma pharmaceutical pharmaceuticals
pharmacies pharmacy phase philosophy phishing phone phones photo photography photos physical physiotherapy pick pickup pillars pilot pin
pioneering pipeline pipelines piping pitch pixel place placed placement placements plan planet planning plans plant plants plastic plastics
plate platform platforms play playbook playbooks player players please plug plugin plugins plumbing pneumatic pneumatics pocket podcast
podcasts pods point points policies policy polymers pool poor popular port portable portal portals portfolio portfolios ports position
positioning positive possibilities possible post posted posters posting posts posture potential power powered powerful powerhouse powering
powers practical practice practices pragmatic pre precise precision prediction predictive prefer preferred premier premium prep prepaid
preparation prepare preparing presence present presentation presentations press pressure prestigious prevention preventive preview price
prices pricing primary principles print printed printer printers printing prior prioritizing priority privacy private privileged proactive
problem problems procedures process processed processes processing processor processors procurement product production productivity products
professional professionals profile profiles profit program programmable programmatic programme programming programs progress progressive
project projection projectors projects promise promising promo promote promoting promotion promotional promotions prompt prompts proof
properties property proposal proposition proprietary protect protected protecting protection protocol prototype prototyping proud proudly
proven provide provided provider providers provides providing provisioning public publication publications publish published publisher
publishers publishing pull pump pumps pupils purchase purchasing pure purpose push put putting qualification qualified quality quantity
quantum quarterly queries query quest question questions queue quick quickly quiz quizzes quotation quotations quote quotes race rack racks
radio radiology rail raise range rank ranked ranking rankings ransomware rapid rate rated rates rating ratings ratio raw reach reached read
reader readers readiness reading ready real reality really realtime receipt receipts receivables receive received recent reception
receptionist recharge recipes recognised recognition recognized recommendation recommendations recommended reconciliation record recording
records recover recovery recruit recruiter recruiters recruiting recruitment recycling redefine redefined redefining redesign reduce reduced
reduction refer reference references referral referrals refresh refunds refurbished region regional register registered registers registrar
registration registrations registry regression regular regulated regulatory reimagine reimagined reimagining reject related relation
relations relationship relationships release releases reliability reliable relocation rely remediation remember reminder reminders
remittance remote removal remove rendering renew renewable renewal renewals renovation rent rental rentals repair repaired repairing repairs
repeat replace replacement replay replies reply report reporting reports repository representative reputation request requests required
requirement requirements research reseller resellers reserved reset reshaping residency resident residential resilience resilient resolution
resort resorts resource resources response responsibility responsible responsive rest restaurant restaurants restoration restore
restructuring result results resume retail retailer retailers retainer retention retrieval retrofit return returns revamp revenue reverse
review reviewed reviews revolution revolutionize revolutionizing reward rewards rich ride right rights ring rise rising risk road roadmap
roads robot robotic robotics robots robust rocket rockets role roles roll rolling rollout roof roofing room rooms root roots round route
router routers routing rubber rugged rule rules run running runs runtime rural safe safeguard safer safety salary sale sales salon salons
same sample samples sandbox satellite satellites satisfaction satisfied save saved saving savings say scaffolding scalability scalable scale
scaled scales scaling scan scanner scanners scanning scenario scene schedule scheduled scheduling schema scheme schemes school schools
science sciences scientific scooter scooters scope score screen screening screens screws script scripting scripts scroll seamless seamlessly
search searches searching season seat seats sec second secondary seconds secret secretarial section sections sector sectors secure secured
securing securities security see seed seekers segment segmentation segments select selected selection selectors self sell seller sellers
selling semantic semiconductor send senior sense sensing sensor sensors sent sentiment serial series serve served server serverless servers
service services servicing serving session sessions set sets setting settings settlement settlements setup seven shape shaping share shared
shareholder shares sharing sheet sheets shelf shield shift shifting shine ship shipment shipments shipped shipping ships shoot shop shopper
shoppers shopping shops short should show showcase showroom showrooms shows side sign signage signal signature signatures signing signs
signup simple simplicity simplified simplify simplifying simply simulate simulation simulations since single site sites six size skill
skilled skills skin slide slider slot slots slow small smart smarter smartphone smartphones smile smooth social society soft software
softwares soil solar sold solid solution solutions solve solved solving some something sometimes soon sort sound source sources sourcing
sovereign spa space spaces spare spares spas spatial speak speaker speakers speaking speaks spec special specialised specialist specialists
speciality specialization specialized specializing specialties specialty specific speech speed spend spiritual split spoken sports spot
spotlight spreadsheet spreadsheets springs sprint sprints stack staff staffing stage stainless stakeholder stall stand standalone standard
standards star stars start started starting starts startup startups state statement statements static station stationery stations
statistical statistics status statutory stay steel step steps stick still stock stocks stone stop storage store storefront stores stories
story storytelling strategic strategies strategy stream streaming streamline streamlined streamlining street strength strengthen
strengthening stress strong stronger structural structure structured struggling stuck student students studies studio studios study stunning
style stylish sub subject submission submissions subscriber subscribers subscription subscriptions subsidiaries subsidiary subtitles succeed
success successful successfully suite suites summary super superior supermarket supermarkets supplier suppliers supplies supply support
supported supporting supports surface surgical surveillance survey surveys suspended sustainability sustainable swap swipe switch switches
switchgear switching syllabus sync synced synchronization synergy synthesis system systematic systems table tables tablet tablets tag
tagging tags tailor tailored take taking talent talk talking talks tamper tap target targeted targeting targets task tasks tax taxation
taxes taxi taxis tea teach teacher teachers teaching team teams teamwork tech technical technician technicians technological technologies
technology telecom telecommunications telematics telemedicine telemetry telephone telephony tell temperature template templates temple
temples temporary ten tenant tenants tender tenders term terminal terminals terms territory test tested testimonials testing tests text
textile textiles than thanks that the theatre theft theme themes then therapy there therefore thermal these thesis thin things think
thinking thinks third this thorough though thought thoughtful thoughtfully thoughts thousands thread threads threat threats three thrive
through ticket ticketing tickets tier tiles time timeless timeline timely times timing tips tired title to today together token tomorrow
tool tooling toolkit tools top topics total touch tour tourism tours towards towers town trace traceability track tracker trackers tracking
trade trademark trader traders trading traditional traffic trail train trained trainer trainers training trainings transaction transactional
transactions transcription transfer transfers transform transformation transformative transformer transformers transforming transit
transition translate translation transmission transparency transparent transport transportation travel treasury treatment tree trend
trending trends trial trials trigger trip trips troubleshooting truck trucks true trust trusted try tuning turbines turn turnaround turning
turnkey turnover turns tutorials tutoring tutors twenty twin twins two type types typical typing typography ultimate ultra unbeatable
uncover under understand understanding underwriting unified unify unique unit units universal universe universities university unleash
unlike unlimited unlock unlocking unmatched unparalleled up upcoming update updated updates upgrade upgrades upload upskill upskilling
uptime urban urgent usability usage use used useful user users using utilities utility validate validated validation valuable valuation
value values valve valves variable various vector vehicle vehicles velocity vendor vendors venture ventures venue verification verified
verify versatile version vertical verticals very vessels veterinary vetted vibe video videos view viewer views villa villas viral virtual
virtualization virus visibility vision visit visiting visitor visitors visual visualisation visualization visualize voice voices volume
vouchers vulnerability wagers walk walkthrough walkthroughs wall wallet wallets walls want warehouse warehouses warehousing warm warning
warranty waste watch watches water wave way ways weak wealth wear wearable wearables weather web webinar webinars website websites wedding
weddings week weekend weekly weeks weighbridge weight welding well wellness what whatever when where whether which while white who whole
wholesale wholesaler wholesalers why wide widget will win wind window winner winning wins wire wired wireframe wireframes wireless wiring
wise wishlist with withdraw within without witness women wood wooden words work worked worker workflow workflows workforce working workplace
workplaces works workshop workshops workspace workspaces workstations world worldwide would write writing yard year yearly years yes yield
yours yourself zero zone
`;

export const ORDINARY_WORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter(Boolean));
