/**
 * First names common enough to greet somebody by when only their address says it: rahul@, priya.shah@.
 *
 * "enq@" and "link@" look like names too, so a word that isn't here gets "Hi there,", unless the name came with a surname from
 * somewhere else or you typed it (greetedName in services/composer.ts). Left out on purpose: surnames, places, and words a shared
 * mailbox could be called ("market", "sydney", "prince"). Add a name you miss, in small letters without accents.
 */
const NAMES = `
aabha aabid aadarsh aadesh aadhya aadi aadil aaditi aaditya aakanksha aakansha aakarsh aakash aaliya aaliyah aalok aamir aamna aanand aanchal aanya
aaqib aaradhya aarav aarif aarohi aaron aarti aarush aarushi aarya aaryan aashish aashna aashutosh aasif aasim aastha aatif aatish aayush aayushi
abbas abby abdelrahman abdulaziz abdulla abdullah abdulrahman abel abha abhay abhi abhijeet abhijit abhijith abhijot abhilash abhilasha abhimanyu
abhinandan abhinav abhinaya abhiram abhirami abhiroop abhishek abid abida abigail abiodun abraham abrar abubakar abuzar achyut adam adarsh adebayo
adeel adele adeline adeola adesh adheesh adhiraj adi adiba adil adit aditi aditya adnan adrian adriana adrien adrienne advait advaita advaith adwait
adya afreen afroz afsana afshan aftab afzal agata agnes agnieszka agus agustin ahmad ahmed ahmet ahsan aidan aijaz aileen aimee aisha aishani aishwary
aishwarya ajay ajaya ajeet ajeeth ajinkya ajit ajith ajitha ajmal ajoy akanksha akansha akarsh akash akbar akeel akhil akhila akhilesh akhtar akif
akiko akira akram akriti akshar akshat akshata akshatha akshay akshaya akshita akul alaap alain alan alana alankar alastair albert alberto alec aleem
alejandra alejandro aleksandar aleksander aleksandra alessandra alessandro alessia alessio alex alexander alexandra alexandre alexandros alexandru
alexei alexey alexia alexis alfie alfonso alfred alfredo ali alice alicia alina alisa alisha alison alissa alistair alister aliya alka allan allen
allison allyson alok aloke alpa alpana alpesh altaf alvaro alvin alyson alyssa amaan amala amalia aman amanda amandeep amandine amar amardeep
amarendra amarjeet amarjit amarnath ambarish ambika ambrish ameen ameena ameer ameet amelia amelie amey ameya amina aminata amir amish amisha amit
amita amitabh amitava amitesh amith amjad amlendu ammar ammara amod amogh amol amoli amrit amrita amritha amritpal amruta amrutha amulya amy ana
anagha anahita anais anam anand anandi anandita anant ananth anantha ananya anas anastasia anay anders andi andre andrea andreas andreea andrei
andreia andres andrew andrey andriy andrzej andy aneel anees aneesa aneesh aneesha aneet aneeta aneta angad angela angelica angelika angelina angelo
angie angus anika aniket anil anima animesh anindita anindo anindya anirban aniruddh aniruddha anirudh anirudha anish anisha anishka anita anitha anja
anjali anjan anjana anjani anju anjum ankesh ankit ankita ankith ankur ankush anmol ann anna annabel annapurna anne annemarie annette annie annika
anoop anoushka ansh anshika anshita anshu anshul anshuman antara antariksh anthony antoine antoinette anton antonella antonia antonio antony anu
anubha anubhav anuj anuja anup anupam anupama anuradha anurag anuroop anurup anusha anushi anushka anushree anushri anustup anusuya anvesh anvi anvita
anwar aparajita aparna apeksha apoorv apoorva aprajita apurv apurva aqib aqsa aradhana aradhya arash aravind aravinda arbaaz arbaz archan archana
archisman archit archita areeb arghya arham ariana arianna arif arifa arijit arindam arisha aritra arjit arjun arlene armaan arman armando armin arnab
arnaud arnav arnold arohi arpan arpana arpit arpita arpitha arsalan arshad artem arthur arti arturo arul arun aruna arunabh arunava arundhati arunima
arushi arvind arvinder arya aryaman aryan asad aseem asha asheesh asher ashfaq ashima ashish ashita ashlee ashleigh ashlesha ashley ashna ashok ashraf
ashutosh ashvin ashvini ashwani ashwath ashwin ashwini asif asim asit aslam asma asmi asmita assaf astha astrid atanu atharv atharva atin atish
atishay atul atulya augusto aurelie aurelien avaneesh avani avantika avdhesh avi avigail avijit avik avinash aviral avishek avneesh avneet avni
awadhesh axel ayaan ayan ayaz ayelet ayesha aylin ayman aymen ayodele ayse aysegul ayub ayumi ayush ayushi ayushman azam azeem azhar azim aziz babar
babatunde babita badar badri badrinath bagus bahram bala balachandar balachander balaji balakrishna balakrishnan balamurugan balaram baldev balkrishna
balraj balram balwant balwinder bambang barbara barkha barnali barney barry bart bartosz barun basab basant basavaraj basel basit baskar basma bassam
bassem bastian bastien bayu beata beatrice beatrix beatriz becky behnam behrouz behzad belinda ben benedict benedikt benjamin benoit bernadette
bernard bernardo bernd bernhard bernice bertrand beth bethany bettina betty bhagirath bhagyashree bhagyashri bhakti bhalchandra bhanu bhanupriya
bharat bharath bharathi bharati bhargav bhargava bhargavi bharti bhaskar bhaswati bhaumik bhavana bhavani bhavanishankar bhavesh bhavik bhavika bhavin
bhavini bhavisha bhavna bhavya bhawana bhawna bhoomi bhoomika bhumi bhumika bhupen bhupendra bhupesh bhupinder bhushan bhushana bhuvan bhuvana
bhuvanesh bhuvaneshwari bianca bibhas bidisha bijal bijay biju bikash bikram bikramjit bilal bimal bina binay bindiya bindu bineet binit binita binod
binoy bipasha bipin birendra birgit bishal biswa biswajit biswanath biswojit bjoern bjorn blanca boaz bob bobby bodhisattva bogdan bonnie boris brad
bradley brandon brenda brendan brent bret brett brian brianna bridget brigitte brij brijesh brijmohan brinda brittany bruce bruna bruno bryan budi
bukola burak bushra caitlin callum calvin cameron camila camilla camille candace candice canute carina carl carla carlo carlos carly carmen carol
carole carolina caroline carolyn carsten casey cassandra catalina catarina caterina catherine cathy cecile cecilia cedric celeste celia celine cemal
cesar chad chaim chaitali chaitanya chaithra chaitra chakradhar champak chanchal chandan chandana chandani chandni chandra chandrababu chandrakala
chandrakant chandramohan chandran chandrasekhar chandrashekar chandrashekhar chandresh chandrika chantal charan charanjeet charanjit charlene charles
charlie charlotte charu charul charulata charvi cheryl chetan chetana chethan chetna chhaya chiamaka chidi chidinma chinedu chinmay chinmaya chinmayee
chinmayi chinonso chintan chioma chirag chiranjeev chiranjeevi chiranjib chirantan chitra chitrak chitranjan chloe chris christa christelle christian
christiane christina christine christof christofer christoph christophe christopher christy chukwuemeka cindy citra claire clara clarissa claudia
claudio claus clement cliff clifford clive colette colin colleen connie connor conor conrad constantin cora corey corina corinna corinne cornelia cory
courtney craig cristian cristiano cristina curtis cynthia cyril daan dafna daisuke daisy daksh daksha dakshesh dale dalia dalip daljeet damian damien
damini damodar damon dan dana daniel daniela daniele daniella danielle danilo danish daniyal danny daphne daria dario darius dariush darrell darren
darryl darshan darshana darshil darshini darshit daryl dashrath dattatray dattatreya daud dave david davide dawid dawn dawood dayanand dean deanna
debabrata debadrita debajyoti debal debanjan debanjana debashis debashish debasis debasish debasmita debbie debjani debjit deblina debopriya deborah
debra debraj declan deebak deeksha deepa deepak deepali deepam deepanjali deepanjan deepankar deepansh deepanshu deependra deependu deepesh deepika
deepinder deepmala deepshikha deepthi deepti deesha delphine denis denise dennis derek derrick desmond detlef devadatta devang devangi devansh
devanshi devanshu devarshi devashish devashree devayani devdas devdatt deven devendra devendran devesh devika devina devinder devjit devna devraj
devyani dewang dewi dhairya dhanalakshmi dhananjay dhananjaya dhanashree dhanashri dhanesh dhanish dhanraj dhanush dhanya dhara dharam dharani
dharmendra dharmesh dharmik dhatri dhaval dhawal dheeraj dhilip dhinesh dhiraj dhiren dhirendra dhivya dhriti dhritiman dhrumil dhrumit dhruti dhruv
dhruva dhruvi dhruvil dhvani dhwani dian diana diane dianne dibyendu didier diego dieter dietmar digambar diganta digvijay dileep dilip diljeet diljit
dilshad dilsher dimas dimitri dimitrios dimitris dimple dina dinakar dinakaran dinanath dinesh dinkar diogo dipa dipak dipali dipanjan dipankar
dipanwita dipen dipendra dipesh dipika dipti dirk disha dishant divakar divakaran divesh divij divit divya divyanka divyansh divyanshi divyanshu
divyesh diwakar dmitri dmitriy dmitry dmytro dolly dolores dominic dominik dominique donald donna doreen doris dorothea dorothy doug douglas drew
drishti duncan durga durgaprasad durgesh dushyant dustin dwaipayan dwarakanath dylan ebru ed eddie edgar edith edmund eduard eduarda eduardo edward
edwin eesha ehab ehsan ehtesham eileen eitan ekansh ekaterina ekta elad elaine elango eleanor elena eleni eleonora elham elias elif elijah elisa
elisabeth elise eliza elizabeth ella ellen ellie elliot elliott elodie eloise elsa elvira emad emanuel emanuela emeka emil emile emilia emilie emilio
emily emma emmanuel emre endah enrico enrique enzo ercan eren erhan eric erica erik erika erin erkan ernest ernesto erol erum esha eshaan eshan eshita
eshwar esra essam esteban estefania estelle esther eswar ethan etienne eugene eugenia eunice eva evan evangelos evelyn evgeniy evgeny ewa ewan ewelina
eyal ezhil fabian fabien fabio fabrice fabricio fabrizio fadi fahad faheem fahim faisal faiz faiza faizal faizan fajar falak falguni faraaz farah
faraz fardeen fareed farhad farhan farhana farheen farid farida fariha farooq farrukh faruk faryal farzad farzaneh fatema fathima fatih fatima fatma
fatou fawad faysal fazal federica federico felicia felicity felipe felix femi fenil fereshteh ferhat fernanda fernando feroz filipa filipe filippo
fiona firdaus firoz fitri fiza flavia flavio florian floris folake frances francesca francesco francine francis francisca francisco francois francoise
frank franz fred freddie freddy frederic frederick frederik fredrik friedrich fritz funmi furkan gabor gabriel gabriela gabriele gabriella gabrielle
gael gagan gagandeep gaganjot gajanan gajendra ganapathi ganapathy ganapati ganesh ganeshan gareth gargi garima garry garv garvit garvita gary gaurang
gaurav gauri gautam gautami gautham gavin gayathiri gayathri gayatri geeta geetanjali geetha geethanjali geetika gemma genevieve geoff geoffrey george
georgi georgina georgios gerald geraldine gerard gerardo gerd gerhard gerrit ghada ghanshyam ghazala ghulam giacomo gianluca gianni gilad gilang
gilbert gilberto gilles gina giorgia giorgio giorgos giovanna giovanni girdhar giridhar girija girish gisela gita gitanjali gitesh gitika giulia
giulio giuseppe gladys glen glenda glenn gloria gnanesh gnaneswar gobind gokhan gokul gokulnath goncalo gonzalo gopal gopala gopalakrishnan
gopalkrishna gopi gopika gopikrishna gopinath goran gordon gourav goutam goutham govind govinda gowri gowtham grace graham greg gregoire gregor
gregory greta grzegorz guido guillaume guillermo gulshan gunjan gunter gurbaksh gurdeep gurjeet gurmeet gurmukh gurpreet gursimran gurudatt guruprasad
guruprasath gururaj gurvinder gustav gustavo gwen gwendolyn gyanendra gyanesh habib habiba hadi hafeez hafiz haider hailey hajra hakan hakeem hakim
haleema haley halil hamed hameed hamid hamida hamidreza hamish hammad hamsa hamza hana hania hanif hanish hanna hannah hannes hans hansa hansika
hanumanth hany haoran harald hardeep hardik haresh hari haribabu haridas hariharan harikrishna harikrishnan harini hariom hariprasad haris harish
harisha haritha harivansh harjeet harjinder harjit harkirat harleen harman harmanpreet harmeet harnish harold haroon harpal harpreet harriet harrison
harry harsh harsha harshad harshada harshal harshali harshavardhan harshil harshini harshit harshita harshitha harshul harshvardhan harshwardhan
harsimran haruka haruki haruto harvey hasan haseeb hashim hasita hasmukh hasnain hassan hatem hatim hayley hazel hazem heather heba hector heena heet
heidi heike heiko heinrich helen helena helene helga helmut hema hemal hemali hemang hemangi hemangini hemanshu hemant hemanth hemlata hemraj hendra
hendrik henning henri henrietta henrik henrique henry herbert herman hermann hernan herve hesham hetal hetvi hiba hideki hieu hilary hilda himadri
himani himansh himanshi himanshu himesh hina hinal hira hirak hiral hiranmay hiren hirendra hiroki hiroko hiroshi hiroyuki hisham hitarth hiten
hitendra hitesh holger holly horst hossam hossein howard hriday hridya hrishik hrishikesh hristo hrithik hrushikesh hrutik hubert hugh hugo humaira
humayun humberto hung huong husain huseyin husna hussain hussein huyen huzaifa huzefa hyejin hyunwoo iain ian ibrahim idan idris ifeanyi ifeoma
iftekhar iftikhar ignacio igor ihab ijaz ikechukwu ikram ilan ilango ilaria ilesh ilker ilona imad iman imran imtiaz imtiyaz inayat indah inder
inderjeet inderjit inderpreet indira indraja indrajeet indrajit indraneel indrani indranil indu ines inga ingo ingrid ioana ioannis ionut ipsita iqbal
iqra irem irena irene irfan irfana irina iris irma irshad isaac isabel isabella isabelle isaiah isha ishaan ishan ishana ishani ishant ishaq ishika
ishita ishwar ishwari ishwarya ismail israr itai itamar ivan ivana ivo iwan iwona izabela izhar jabeen jabir jacek jack jackie jackson jacob
jacqueline jacques jade jafar jagadeesh jagadish jagan jagannath jagannathan jagat jagbir jagdeep jagdeesh jagdish jagjeet jagjit jagmohan jagrati
jagriti jagruti jahangir jahanzeb jahnavi jai jaideep jaidev jaime jaimin jainam jaiprakash jairaj jairam jaishankar jaishree jaiveer jake jakob jakub
jalaj jaleel jalil jalpa jamal jameel james jamie jamil jamila jan jana janak janaki janardan janardhan janardhana janet janhavi janice janine janis
janusz janvi jared jaroslav jaroslaw jasbir jash jaskaran jasleen jasmeet jasmin jasmine jason jaspal jasper jaspinder jaspreet jasvinder jaswant
jaswinder jatin jatinder javed javeed javier jawad jawahar jawed jay jaya jayachandran jayadev jayakumar jayalakshmi jayalalitha jayan jayant jayanta
jayanth jayanthi jayanti jayaprakash jayaram jayaraman jayashree jayashri jayasimha jayasree jayateerth jayati jaydeep jaydip jayendra jayesh jayita
jaymin jayshree jayshri jean jeanette jeanne jeetendra jeetu jeevan jeff jeffery jeffrey jelena jenna jennifer jenny jens jeremy jeroen jerome jerry
jess jesse jessica jessie jesus jeyakumar jhanvi jiawei jibran jigar jigisha jignasa jignesh jihoon jihye jill jillian jim jimin jimmy jinal jinen
jinesh jing jishnu jisoo jiten jitendar jitender jitendra jitesh jithin jitin jivan jiwon joachim joan joana joanna joanne joao joaquin jochen joe
joel joerg joginder johan johanna johannes john johnny joko jolanta jon jonas jonathan jordi jorge jorgen joris jose josef josefina joseph josephine
josh joshna joshua jothi joy joyce joydeep jozef juan juana juanita jubin judith judy juergen jugal juhi jules julia julian juliana julie julien
juliet juliette julio julius junaid juned jurgen justin justina justine justyna jyothi jyothish jyoti jyotika jyotiraditya jyotirmoy jyotsna kabir
kabita kadir kaif kailas kailasam kailash kajal kalaivani kaleem kalim kalpana kalpesh kalyanasundaram kalyani kamakshi kamal kamala kamalesh
kamaljeet kamil kamila kamini kamlesh kamna kamran kanchan kanchana kanhaiya kanika kanishk kanishka kannan kanupriya kanwaljeet kaori kapil karan
karanveer kareem karel karen karim karima karin karina karine karishma karl karla karol karolina karsten karthick karthiga karthik karthika
karthikeyan kartick kartik kartika kartikay kartikey karuna karunakaran kashif kashinath kashish kasper katarina katarzyna kate katerina kateryna
katharina katherine kathir kathleen kathrin kathryn kathy katie katja katrin katrina kaushal kaushik kaustav kaustubh kaveh kavi kavin kavish kavita
kavitha kavya kayla kazuki kazuya kedar kedarnath keertana keerthana keerthi keerti keiko keith kelechi kelly kelsey kelvin kemal ken kendra kenichi
kenji kenneth kenny kenta kerem keren kerry kerstin kesav kesava kesavan keshav ketaki ketan ketki keval kevin keya keyur khadija khaled khalid khalil
khurram khushal khushboo khushbu khushi khyaati khyati kieran kim kimberly kinjal kinnari kinshuk kiran kirit kirsten kirsty kirtan kirthana kirthi
kirti kishalay kishan kishor kishore klaus kofi koichi komal konrad konstantin konstantinos kostas kounal kourosh koushik koustubh koyal kranti kripa
kris krish krishan krishna krishnakant krishnakumar krishnamurthy krishnan krishnendu kristen kristian kristin kristina kristine kristof kristoffer
kriti kritika krunal krupa krupali krutarth kruthika kruti krutika krystian krystyna krzysztof kshama kshitij kshitija kshitiz kuldeep kuldip kulwant
kumaran kumaresan kumud kunal kundan kunj kunjal kunjan kurt kushagra kushal kushan kwabena kwame kyle lachlan laiba laila lakhan lakshay lakshit
lakshman lakshmi lakshmikant lakshmikanth lakshminarayan lakshminarayana lakshmipathi lakshya lalit lalita lalitesh lalith lalitha lamia lara larissa
larry lars lasse laszlo lateef latha latika laura laure lauren laurence laurent laurie lavanya laveena lawrence laxman laxmi laxmidhar laxmikant layla
leah leandro leanne leela leena leif leila lekha lena lennart leo leon leona leonard leonardo leonie lerato leroy lesley leslie leszek leticia levent
lewis leyla liam lidia likhith likitha lilian liliana lillian lily lina linda lindsay lindsey linh lior lisa liz lizzie lloyd logan lohit lohitaksha
lohith loic lokendra lokesh lorena lorenz lorenzo loretta lori lorna lorraine lothar lotte louis louisa louise lourdes lubna luc luca lucas lucia
luciana luciano lucie lucy ludovic ludwig luigi luis luisa luiz luiza lukas lukasz luke lutz lydia lynda lynn lynne maansi maarten maayan maaz maciej
madan madeleine madhav madhavan madhavendra madhavi madhu madhukar madhulika madhumati madhumita madhumitha madhur madhura madhuri madhusmita
madhusudan madhusudhan madhuvanti madhvi madiha magali magda magdalena maggie magnus mahadev mahadevan mahalakshmi mahalaxmi mahanth mahaveer mahboob
mahdi maheep mahek mahendar mahendra mahendran mahesh maheswaran mahima mahipal mahira mahmood mahmoud mahmud mahnoor mahsa maithili maitrayee
maitreyee maitreyi maitri maja majid makarand makoto malathi malati malavika malaya malcolm malgorzata malhar malika malin malini mallika mallikarjun
mamadou mamata mamta manal manali manan manas manasa manasi manasvi manav mandar mandeep mandira mandvi mandy manfred mangala mangesh mani manik
manikandan manikanta manikanth manimaran manimegalai manini manisankar manish manisha manjari manjeet manjinder manjiri manjot manju manjula manjunath
manjunatha manjusha manjushree manmeet manmohan manohar manoj manon manorama manoranjan manpreet mansi mansoor mansour mansukh mansur manthan manu
manuel manuela manveer manvendra manvi marc marcel marcela marcelo marcia marcin marcio marco marcos marcus marek margaret margarida margarita margaux
margot maria mariam mariana marianne marie marijke mariko marilyn mario marion marisa marisol marissa marit marius mariusz mariyam marjorie mark marko
markus marlene marta martha martijn martin martina martine marty martyna marvin marwa marwan mary maryam masahiro masaki masood masoud mateo mateus
mateusz matheus mathew mathias mathieu mathilde matias matilda matt matteo matthew matthias matthieu mattia mattias maureen maurice mauricio maurizio
mauro max maxim maxime maximilian maya mayank mayukh mayumi mayur mayuresh mayuri mazen mazhar medha meena meenakshi meenal meera megan megha meghana
meghna meghraj megumi mehak mehboob mehdi meher mehmet mehmood mehnaz mehran mehrdad mehreen mehul mehwish mei meiling melanie melina melinda melissa
merav meredith mert merve merwyn mette mia micah michael michaela michal micheal michel michela michele michelle mickael midhun miguel mihaela mihai
mihika mihir mikael mike mikhail mikko mikolaj milad milena milin milind milos mina minakshi minal mindy minh minho minji minjun minoru minsu miranda
mireille miriam mirko miroslav misbah mita mital mitali mitchell mitesh mithil mithila mithilesh mithun mithuna mittul mitul mohamad mohamed mohammad
mohammadreza mohammed mohan mohana mohanapriya mohandas mohanlal mohanraj mohini mohit mohnish mohsen mohsin moin moira moiz molly mona monali
monalisa monica monika monique monisha monojit monu morgane moritz morten morteza moshe mostafa moumita mounish mousam moussa moustapha mousumi mridul
mridula mrinal mrinalini mrityunjay mrudul mrudula mrunal mrunali mrunalini mrunmayee mrunmayi mubarak mubashir mubeen mudassar mudassir muddassir
mudit mufaddal mugdha muhammad muhammed mujahid mujeeb mukesh mukta mukul mukund mukundan mukundh mumtaz muneeb muneer munir munira munish murad
murali muralidhar muralidharan murari murat muriel murtaza murugan musa mushtaq muskaan muskan mustafa muthu muthukumar muzaffar muzammil mylene myles
myriam nabajit nabarun nabeel nabeela nabil nabila nabin nachiket nadeem nader nadia nadim nadine nadir nadja naeem nafees nafisa nagaraj nagarajan
nagaraju nagarjun nagarjuna nagendra nagesh nageshwar nagma nahid nahla naila naim naina naishadh najeeb najma nakul nalin nalini nalinikanta naman
namit namita namitha namrata namratha nancy nanda nandakishor nandakishore nandakumar nandan nandana nandini nandish nandita naoki naoko naomi narain
narasimha narasimhan narasimhulu narayan narayana narayanan narayanaswamy naren narendra naresh nargis narinder narpat naseem naseer nasim nasir
nasreen nasrin nasser natalia natalie natalya nataraj natarajan natasha nathalie nathan nathaniel natraj naushad navaz navdeep naved naveed naveen
naveena navid navin navnath navneet navnit navya nawaz nayab nayan nayana nayna nazia nazim nazir nazish nazli nazneen neeharika neel neelakanta
neelam neelanjan neelesh neelima neelu neeraj neeraja neerav neeru neeta neethu neeti neetika neetu neha nehal neil nelly nelson nemanja nestor nethra
nevil ngoc ngozi nhung nibha nicholas nick nicola nicolas nicole nida nidheesh nidhi nidhish niels nienke nigel nighat nihal nihar niharika nihit
niket niketa nikhil nikhila nikhilesh nikhileshwar nikhitha nikita niklas nikola nikolai nikolaos nikolas nikolay nikos nikunj nilabh nilam nilanjan
nilanjana nilay nilesh nilima nilofar nilofer niloofar nils nilufer nimesh nimisha nimit nimmi ninad nipun niraj nirali niranjan nirav nirban nirbhay
nirbhik nirja nirmal nirmala nirupam nirupama nirvan nisar nisarg nischal nischay nisha nishant nishanth nishchal nishchay nisheeth nishikant nishit
nishita nishith nishtha nita nitesh nithila nithin nithish nithya nithyanandan nitika nitin nitish nitu nitya nityanand nitzan nivedita niveditha
nivetha niyati nizam nizar nkechi nnamdi nneka noa noah noam noel noelia noemi noha noman noopur noora nora norbert norberto noreen noriko norma
norman nosheen nouman noura nripendra numan nuno nupur nuria nurul nusrat nutan obinna oded ofer ofir oguz oguzhan ojas ojaswini okan oksana olaf
olamide oleg oleksandr olena olga oliver olivia olivier olumide oluwaseun omar omer omid omkar omkarnath omprakash omri ondrej onkar onur oren orhan
orit orly osama oscar oskar osman oswald otto ousmane owais owen ozan ozge ozlem pablo padma padmaja padmakar padmanabh padmanabhan padmavathi
padmavati padmini palak palash pallab pallabi pallav pallavi paloma palvi pamela panini pankaj pankaja pankhuri paola paolo parag param paramesh
parameswaran paramita paramjeet paramjit paras pardeep paresh parikshit parimal parin parinita pariniti parisa paritosh parmeet parminder parnika
parth partha parthasarathi parthasarathy parthiv parul parvathi parvathy parvati parveen parveez parvez parvinder parwez pascal pasquale patrice
patricia patricio patrick patrik patrizia patrycja paul paula paulina pauline paulo pavan pavani pavel pavithra pavitra pawan pawel payal payam pedro
peggy penelope pervez pete peter petr petra petros phalguni phani phil philip philipp philippa philippe phillip phoebe phuong phyllis pierre pieter
pietro pilar pinak pinaki piotr piyali piyush pontus pooja poojan poojitha poonam poonkodi poornima poorva poorvi pournima poushali pouya prabal
prabha prabhakar prabhakaran prabhanjan prabhas prabhat prabhavathi prabhjot prabhleen prabhu prabir prabodh prabuddha prachi pradeep pradip pradipta
pradnya pradyumna pradyut prafful praful prafulla pragati pragnesh pragya prahalad praharsh prahlad prajakta prajna prajwal prakash prakhar prakriti
prakruthi pralhad pramila pramit pramiti pramod pranab pranabesh pranali pranathi pranav pranay pranesh pranit pranita pranjal pranjali pranshu
prantik prarthana prasad prasann prasanna prasanta prasanth prasenjeet prasenjit prashansa prashant prashanth prashasti prasoon pratap prateek
prateeksha pratham prathamesh prathap pratheek prathibha prathik prathima prathmesh prathyusha pratibha pratik pratiksha pratima pratishtha pratyush
pratyusha praveen praveena pravesh pravin pravina preeta preetam preetha preetham preethi preeti preetinder preksha prem prema premanand premkumar
prerak prerana prerit prerna preston prinka priscila pritam pritesh prithika prithvi prithviraj priti pritish priya priyabrata priyadarshan
priyadarshini priyadarsini priyal priyam priyamvada priyanath priyank priyanka priyankar priyansh priyanshi priyanshu priyatham priyesh przemyslaw
puja pulak pulkit punam puneet puneeth punit punita punyabrata purab puranjay purnendu purnima purushotham purushottam purva purvi pushan pushkal
pushkar pushpa pushpak pushpalatha pushpanjali pushpendra pushpinder pushpraj putri qadir qamar qasim quang quentin raashid rabab rabia rachael
rachana rachel rachit rachita rachna radha radhakrishna radhakrishnan radhe radheshyam radhey radhika radoslaw radu rafael rafal rafay rafeeq rafi
rafia rafik rafiq rageshree raghav raghavan raghavendra raghu raghunandan raghunath raghuram raghuveer raghuvir raghvendra raheel raheem rahil rahila
rahim rahima rahman rahoul rahul rainer raj raja rajagopal rajagopalan rajalakshmi rajan rajani rajanikanth rajarshi rajasekar rajasekhar rajashekar
rajashekhar rajashree rajashri rajat rajath rajatha rajdeep rajeev rajendar rajendra rajendran rajesh rajeshwar rajeshwari rajeswar rajeswari rajgopal
rajib rajiv rajkiran rajkumar rajlakshmi rajmohan rajnandini rajneesh rajni rajnikant rajnish rajshekhar rajshree rajshri raju rajveer rajvi rakesh
rakhee rakhi raksha rakshit rakshita ralf ralph ram rama ramachandra ramachandran ramakant ramakrishna ramakrishnan raman ramana ramanathan ramandeep
ramani ramanpreet ramaswamy ramdas rameez ramesh rameshwar rami raminder ramiro ramit ramkrishna ramkumar ramnath ramon ramona rampal ramprakash
ramprasad ramya ranadeep ranajit ranbir randall randeep randhir randy ranganath rangarajan rania ranjan ranjana ranjani ranjeet ranjeeta ranjit
ranjita ranjith ranjitha ranveer ranvir raphael raquel rasha rashi rashid rashida rashmi rashmika rasik rasika rasmita rasmus ratan ratheesh rathin
ratna ratnakar ratnesh raul raunak ravali ravi ravichandran ravikant ravikiran ravikumar ravin ravindar ravinder ravindra ravindran ravindranath
raviraj ravisankar ravish ravishankar ravneet raymond raza razia rebecca recep reem reema regina rehan rehana rehman reinhard rekha remi renata renate
renato renaud rene renee renjith renu renuka reshma revanth revathi revathy revati reyaz reza rhea rhonda rhys riaz ricardo riccardo richa richard
rick ricky riddhi riddhima riddhiman ridhi ridhima rikke rima rimjhim rina rishab rishabh rishav rishi rishika rishikesh rishit rishita rishu rita
riteish ritesh rithika rithvik ritika ritu rituparna rituraj ritvik ritwik ritwika riya riyaz rizal rizky rizwan rizwana rob robbie robert roberta
roberto robin rocio roderick rodney rodrigo roger rogerio rohan rohil rohini rohit rohith roland rolf romain roman romil romina romit ron ronak ronald
ronan ronen ronit ronnie roopa roopali roopam roopesh rory rosa rosalie rosalind rosanna rose rosemary roshan roshni rosie ross rotem rounak roxana
roxanne roya rubaiya ruben rubina rucha ruchi ruchika ruchir ruchira ruchit ruchita rudi rudolf rudra rudraksh rudranil rujuta rukhsana rukhsar
rukmani rukmini ruksar rumana rupa rupal rupali rupert rupesh rupinder rushab rushabh rushikesh rushil rushita russell rustam ruth rutika rutuja
ruturaj rutvi rutvij rutvik ryan ryota ryszard ryuichi saad saadia sabarish sabiha sabina sabine sabir sabrina sabu sabyasachi sachin sadaf sadanand
sadashiv sadhana sadhvi sadia sadiq sadiya saeed saeid safdar safia safiya safwan sagar sagarika sagi sahadev sahana sahar sahas sahil sahith sai
saibal saif saifuddin saikat saikiran saikrishna sailaja sailesh saima saipriya saira saish sajal sajan sajeev saji sajid sajida sajith sakina sakshi
salahuddin saleem saleh saleha salim sally salma salman saloni salvatore sam samantha samar samarth samay sambhav sambit samee sameeksha sameena
sameer sameh samer samhita sami samik samiksha samina samir samira sampada sampath sampurna samrat samrath samriddhi samridhi samruddhi samsher samuel
samyak sana sanath sanchit sanchita sandeep sander sandesh sandhiya sandhya sandip sandipan sandra sandrine sandro sandy sangeeta sangeetha
sanghamitra sangita sangram sanika sanjana sanjay sanjaya sanjeev sanjeevani sanjeevi sanjib sanjiv sanjoy sanju sanjukta sankalp sankar sanket sanoj
santanu santhosh santosh sanvi sanya sanyogita sapna saptarshi saqib sara sarada sarah sarang saranraj saranya saraswathi saraswati sarath saravana
saravanakumar saravanan sarbani sarfaraz sarfraz sarika sarita saritha sarla sarmistha saroj sarojini sarthak sarvesh sasank sascha sasha sashank
sashi sashikala sashikant sasikala sasikumar satendra sathish sathiya sathvik sathya sathyanarayana satinder satish satoshi satvik satvir satwik satya
satyabrata satyajeet satyajit satyajith satyaki satyam satyan satyanarayan satyanarayana satyaprakash satyen satyendra saugata saumen saumil saumitra
saumya saurabh saurav savinay savita savitha savitri savneet sayak sayaka sayali sayan sayani sayantan sayantani scott sean sebastian sebastiano
sebastien seema segun sejal sekar sekhar selena selim selina selma selvakumar selvi semih sengottuvelan senthamil senthil senthilkumar seojun sepideh
serdar serena serge sergei sergey sergio serhat serkan sesha seshadri setareh seth seungho severine shabana shabbir shabir shabnam shadab shafiq
shahab shahbaz shaheen shahid shahida shahnawaz shahnaz shahram shahrukh shahzad shahzaib shaila shailaja shailee shailendra shailesh shaishav shaista
shakeel shakil shakila shakir shaktivel shalaka shalin shalini shamal shamanth shambhavi shambhu shambhunath shambu shamika shamim shamima shamsuddin
shane shankar shankara shanmugam shanmukh shannon shantanu shanthi shanti sharad sharada sharadha sharanya sharath sharda shariq sharmeen sharmila
sharmistha sharon sharvari sharvil shashank shashi shashidhar shashikala shashikant shashwat shashwati shaswat shaun shauna shaunak shaurya shawn
shazia shaziya sheeba sheela sheena sheetal shefali sheila shekar shekhar shelley sheraz sheri sherif sherri sheryl shibani shibu shikha shikhar
shilpa shilpi shinji shinya shira shireen shirin shirish shirley shishir shital shiv shiva shivaay shivaji shivakanth shivakumar shivam shivangi
shivangini shivani shivank shivansh shivanshu shivaprasad shivaraj shivaram shivaranjani shivendra shivesh shivkant shivkumar shivlal shivom
shivprasad shivraj shlok shlomi shlomo shmuel shoaib shoban shobha shobhana shobhit shoeb shohei shota shounak shouvik shraddha shradha shravan
shravani shravya shrayan shreedevi shreedhar shreejith shreekant shreemoyee shreenidhi shreepad shreeraj shreeram shreeya shrenik shresth shreya
shreyan shreyansh shreyas shreyash shreyasi shridevi shridhar shrikant shrikanth shrikrishna shrinath shrinidhi shriniket shrinivas shriniwas shripad
shripal shriram shrirang shrish shrishail shriya shrushti shruthi shruti shrutika shuaib shubha shubhada shubhalakshmi shubham shubhangi shubhankar
shubhanshu shubhashree shubhasish shubhendu shubhi shubhjit shubhra shuchi shuchita shweta shwetank shwetha shyam shyama shyamal shyamala shyamali
shyamkumar shyamsundar sibel sibusiso sid siddarth siddesh siddhant siddhanth siddharth siddhartha siddharthan siddhesh siddhi sidharth siegfried
sigrid silke silvana silvia silvio simarjeet simi simon simona simone simran simranjeet simranjit simranpreet sinan sindhu sindhuja sinead siobhan
sipho siraj sireesha sirisha sitaram siti siva sivakami sivakumar sivaraman sivasankar sivasubramanian slawomir smaran smarika smit smita smitesh
smitha smriti smruti sneha snehal snehashish snehasish snigdha sofia sofie sohaib sohail soham sohan soheil sohini soma somasundaram somesh somnath
sonakshi sonal sonali sonam sonia soniya sonja sonu sooraj sooyoung sophia sophie soren soroush soubhik soumen soumendra soumi soumik soumitra soumya
soumyadeep soumyadip soumyajit soundarya sourabh souradeep sourav sourish souvik sovan sowmya spandana sparsh sravan sravani sravanthi sravya sreedevi
sreedhar sreehari sreeja sreejith sreekanth sreekumar sreelakshmi sreelatha sreelekha sreemoyee sreenath sreenidhi sreenivas sreenivasan sreenu
sreepriya sreerag sreeraj sreeram sreeraman sreeranjani sridevi sridhar srihari srijan srijita srikala srikant srikanth srikar srikrishna srilatha
srilekha srinath srinidhi srinivas srinivasan srinjoy srinjoyee srinu sripad sripriya sriram sriranjani srishti srivalli srivani srivatsa srivatsan
srividya srujan srujana sruthi stacey stacy stan stanislav stanislaw stanley stavan stavros stefan stefania stefanie stefano steffen stelios stella
stephan stephane stephanie stephen steve steven stewart stijn stuart stuti subash subhadeep subhadip subhajit subhamoy subhankar subhash subhashini
subhashish subhasish subhasree subhendu subhradeep subhrajit subodh subramani subramaniam subramanian subramanya subrat subrata subroto sucharita
suchismita suchit suchita suchitra sudarsan sudarsanan sudarshan sudeep sudeepta sudesh sudeshna sudha sudhakar sudhanshu sudheer sudhi sudhindra
sudhir sudip sudipta sudipto sue sugandh suganthi sugata suhaib suhail suhani suhas suhasini suhrud sujal sujan sujana sujani sujata sujatha sujay
sujaya sujeet sujit sujith sujoy sukant sukanta sukanya sukesh sukhbir sukhdeep sukhdev sukhendu sukhjinder sukhmani sukhpreet sukhvinder sukhwinder
sukriti sukumar sulaiman sulekha suleman suleyman sulochana sultana sumaira sumaiya suman sumana sumant sumanta sumanth sumantra sumedh sumedha sumeet
sumesh sumit sumita sumitra sumukh sunanda sunayana sundar sundaram sundararajan sundari sundeep sundip suneel suneet suneeta suneetha sungmin sunil
sunita sunitha sunny suparna supratim supreet supreeth suprit suprita supriya surabhi suraj surajit surbhi surekha suren surender surendra surendran
suresh surinder surjeet surjit surya suryakant suryansh suryaprakash susan susana susanna susanne sushant sushanth susheel susheela sushil sushila
sushma sushmita sushmitha susmita susovan suvarna suvendu suvro suyash suyog suzanne sven svetlana svitlana swadhin swagat swagata swagatika
swaminathan swanand swapan swapna swapnali swapnendu swapnil swara swaraj swaran swarna swarnali swarnendu swaroop swarup swastika swathi swathy swati
sweta swetha syamala sylvain sylvia sylvie szymon tabassum tabish tabrez taha taher tahir tahira tajinder takahiro takashi takeshi takuma takuya talha
tamal tamanna tamar tamara tamer tammy tanay tanaya tania tanima tanisha tanishka tanishq tanja tanmay tanmayee tanmoy tanu tanuj tanuja tanushree
tanushri tanveer tanvi tanvir tanya tapan tapas tapash tapasya tara tarak taran taranjeet taranjit taranpreet tarek tarini tariq tarishi tarun taruna
tasneem tathagata tatiana tatjana tatsuya tauqeer tauseef tausif tayyab ted teemu teguh tejal tejas tejashree tejashri tejashwini tejasvi tejaswi
tejaswini tejendra tejinder tejpal tendai tenzin terence teresa terri terry tess tessa tetsuya thabo thandi thanh thanigaivel thao thea themba
thenmozhi theo theodor theodore theresa therese thiago thibault thibaut thierry thijs thilak thirumalai thomas thorsten thulasi thuy tiago tiana
tiffany tiina tilak tim timo timothy timur tina tirth tirthankar titus tobias toby todd tolga tom tomas tomasz tomer tomislav tommaso tommy tomoko
tomoya tony torben torsten tracey tracy trang travis trevor tribhuvan tricia trideep tridib trilok triloki trinh tripti trish trisha trishala trishna
tristan triveni trung trupti tuan tugba tuhin tulika tulsi tunde tuomas tushar tyler tyrone ubaid uday udaya udit udita ugochukwu ugur ujjwal ujjwala
ujwal ujwala ulrich ulrika ulrike uma umair umakant umakanth umang umapathi umar umashankar umberto umer umesh umit unmesh unnati unni unnikrishnan
upasana upasna upendra urjit urmila ursula urszula urvashi urvi usama usha usman utkal utkarsh utkarsha utpal uttam uttara uttiyo uwe uzair uzma vaani
vadim vahid vaibhav vaibhavi vaidehi vaidyanathan vaijayanti vaishakh vaishali vaishnav vaishnavi valentin valentina valeria valerie valerio vallabh
vallari vamshi vamsi vanaja vandana vandita vanessa vani vanita vanitha vansh vanshika varad varadaraj varadarajan varaprasad vardhan varsha varshini
varun vasant vasanth vasanthi vasile vasilis vasu vasudev vasudeva vasudevan vasudha vasuki vasundhara vatsal vatsala ved vedant vedanth vedanti
vedavyas vedika vedprakash vedraj veena veer veera veerabhadra veeramani veerbhadra veerendra veeresh velmurugan venkat venkata venkataiah
venkatakrishnan venkatanarayana venkataraman venkataramana venkatesan venkatesh venkateshwar venkateswara venkateswaran venkateswarlu venkatraman venu
venugopal vera verena veronica veronika veronique vesna vetrivel vibha vibhav vibhavari vibhor vibhu vibhuti vicente vicki vicky victor victoria vidhi
vidhu vidhya vidisha vidit vidushi vidya vidyanand vidyasagar vidyut vighnesh vignesh vigneshwar vijay vijaya vijayakumar vijayalakshmi vijayan
vijayaraghavan vijayashree vijaykumar vijender vijendra vijesh vijeta vijit vikas vikash vikesh vikram vikramaditya vikramjeet vikramjit vikrant
viktor viktoria viktoriia vimal vimala vimlesh vinay vinaya vinayak vince vincent vincenzo vineela vineet vineeta vineeth vineetha vinesh vinicius
vinit vinita vinith vinitha vinod vinodh vinoth violeta vipan vipin viplav vipul viraaj viraj viral virat viren virendar virender virendra viresh
virginie vishakha vishal vishant vishesh vishnu vishnupriya vishwa vishwajeet vishwajit vishwanath vishwas vishwesh viswanadh viswanath viswanathan
viswas vitalii vitaly vithal vithika vitthal vittoria vittorio vivaan vivan vivek vivekanand vivekananda vivian viviana vivien vivienne vlad vladimir
vladislav volkan volker volodymyr vrajesh vrinda vrishali vrunda vrushab vrushali vyankatesh vyom wael waheed waheeda wahid wahyu wajid waldemar
waleed walid walter wanda wanjiku waqar waqas warren waseem wasim wayne wei wendy wenjie werner wesley widya wiktor wilfried wilhelm will willem
william willie wim winston wojciech wolfgang wouter xavier xiaoming xiaoyu ximena xin xinyi yaakov yadnesh yadunath yael yair yajur yamini yamuna yana
yaniv yann yannick yannis yanti yaqoob yaqub yara yaron yaroslav yasaman yaseen yasemin yash yashas yashasvi yashaswi yashaswini yashika yashoda
yashodhan yashodhara yashpal yashraj yashvardhan yashvi yashwant yashwanth yasin yasir yasmeen yasmin yasser yassine yasuhiro yatharth yathish yatin
yatindra yatish yehuda yejin yemi yeshwant yeshwanth yevgeny yichen yifan yitzhak yoav yoganand yogananda yogendra yogendran yogesh yogeshwar
yogeshwari yogi yogita yograj yoko yolanda yonatan yosef yoshiko yossi yosuke younis younus yousaf yousef youssef yousuf yuchen yufei yugal yugandhar
yugendhar yuka yuki yukiko yuko yukta yukti yulia yuliia yuliya yumi yunus yuri yuriy yusra yusuf yusuke yuta yuto yuval yuvaraj yuvika yuvraj yves
yvette yvonne zachary zafar zaheer zahid zahida zahir zahra zaid zain zainab zakaria zakir zakiya zara zareen zarina zbigniew zdenek zeba zeenat
zeeshan zeev zehra zeynep ziad zihan ziyad zoe zofia zohaib zoheb zohra zoltan zoran zoya zsofia zsolt zubaida zubair zubin zulfikar zulfiqar zuzana
`;

export const FIRST_NAMES: ReadonlySet<string> = new Set(NAMES.trim().split(/\s+/));

/** Whether this word is a common first name, however it's written ("José", "PRIYA"). */
export const isFirstName = (word: string): boolean => FIRST_NAMES.has(word.normalize('NFKD').replace(/[^a-z]/gi, '').toLowerCase());
