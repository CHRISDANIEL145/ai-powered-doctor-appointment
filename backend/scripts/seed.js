import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import 'dotenv/config';

// Connect to MongoDB
await mongoose.connect(`${process.env.MONGODB_URI}/prescripto`);
console.log('Connected to MongoDB');

// Doctor Schema
const doctorSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    image: { type: String, required: true },
    speciality: { type: String, required: true },
    degree: { type: String, required: true },
    experience: { type: String, required: true },
    about: { type: String, required: true },
    available: { type: Boolean, default: true },
    fees: { type: Number, required: true },
    slots_booked: { type: Object, default: {} },
    address: { type: Object, required: true },
    date: { type: Number, required: true },
});

// User Schema
const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    image: { type: String, default: "https://ui-avatars.com/api/?name=User&background=5f6FFF&color=fff" },
    address: { type: Object, default: { line1: '', line2: '' } },
    gender: { type: String, default: "Not Selected" },
    dob: { type: String, default: "Not Selected" },
    phone: { type: String, default: '0000000000' },
});

const Doctor = mongoose.models.doctor || mongoose.model('doctor', doctorSchema);
const User = mongoose.models.user || mongoose.model('user', userSchema);

// Comprehensive doctors data - 24 doctors across all specialties
const doctors = [
    // General Physicians (4)
    {
        name: "Dr. Rajesh Kumar",
        email: "rajesh.kumar@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-hansome-young-male-doctor-man_171337-5066.jpg",
        speciality: "General physician",
        degree: "MBBS, MD (General Medicine)",
        experience: "8 Years",
        about: "Dr. Rajesh Kumar is a highly experienced general physician with expertise in managing chronic diseases, preventive healthcare, and acute medical conditions. He believes in a patient-centered approach and takes time to understand each patient's unique health needs.",
        available: true,
        fees: 500,
        address: { line1: "Fortis Hospital, Sector 62", line2: "Noida, Uttar Pradesh" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Priya Sharma",
        email: "priya.sharma@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/woman-doctor-wearing-lab-coat-with-stethoscope-isolated_1303-29791.jpg",
        speciality: "General physician",
        degree: "MBBS, DNB (Family Medicine)",
        experience: "5 Years",
        about: "Dr. Priya Sharma specializes in family medicine and provides comprehensive healthcare for patients of all ages. She focuses on preventive care, health education, and managing common illnesses with a holistic approach.",
        available: true,
        fees: 400,
        address: { line1: "Apollo Clinic, MG Road", line2: "Gurugram, Haryana" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Amit Verma",
        email: "amit.verma@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/pleased-young-male-doctor-wearing-medical-robe-stethoscope_409827-254.jpg",
        speciality: "General physician",
        degree: "MBBS, FCGP",
        experience: "12 Years",
        about: "Dr. Amit Verma has over a decade of experience in general medicine. He is known for his accurate diagnoses and effective treatment plans. His areas of expertise include diabetes management, hypertension, and respiratory disorders.",
        available: true,
        fees: 600,
        address: { line1: "Max Hospital, Saket", line2: "New Delhi" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Sneha Reddy",
        email: "sneha.reddy@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/beautiful-young-female-doctor-looking-camera-office_1301-7807.jpg",
        speciality: "General physician",
        degree: "MBBS, MD",
        experience: "6 Years",
        about: "Dr. Sneha Reddy provides compassionate primary care with special focus on women's health issues, thyroid disorders, and lifestyle diseases. She emphasizes preventive health checkups and patient education.",
        available: true,
        fees: 450,
        address: { line1: "Care Hospital, Banjara Hills", line2: "Hyderabad, Telangana" },
        date: Date.now(),
        slots_booked: {}
    },

    // Gynecologists (4)
    {
        name: "Dr. Kavitha Menon",
        email: "kavitha.menon@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/medium-shot-smiley-doctor-with-coat_23-2148814212.jpg",
        speciality: "Gynecologist",
        degree: "MBBS, MS (OBG), DNB",
        experience: "15 Years",
        about: "Dr. Kavitha Menon is a renowned gynecologist and obstetrician with 15 years of experience in high-risk pregnancies, laparoscopic surgeries, and infertility treatments. She has successfully delivered over 3000 babies.",
        available: true,
        fees: 800,
        address: { line1: "Cloudnine Hospital, Koramangala", line2: "Bangalore, Karnataka" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Anita Gupta",
        email: "anita.gupta@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-smiling-female-doctor_171337-5024.jpg",
        speciality: "Gynecologist",
        degree: "MBBS, DGO, FICOG",
        experience: "10 Years",
        about: "Dr. Anita Gupta specializes in PCOS treatment, menstrual disorders, and minimally invasive gynecological surgeries. She is committed to providing personalized care for women at every stage of life.",
        available: true,
        fees: 700,
        address: { line1: "Manipal Hospital, Dwarka", line2: "New Delhi" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Deepa Krishnan",
        email: "deepa.krishnan@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/front-view-female-doctor_23-2148847621.jpg",
        speciality: "Gynecologist",
        degree: "MBBS, MD (OBG)",
        experience: "7 Years",
        about: "Dr. Deepa Krishnan focuses on adolescent gynecology, fertility consultation, and prenatal care. She uses the latest diagnostic techniques and believes in empowering women with knowledge about their reproductive health.",
        available: true,
        fees: 600,
        address: { line1: "Aster MIMS, Calicut Road", line2: "Kozhikode, Kerala" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Rekha Bhat",
        email: "rekha.bhat@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/doctor-with-stethoscope-hands-hospital-background_1423-1.jpg",
        speciality: "Gynecologist",
        degree: "MBBS, MS, FMAS",
        experience: "9 Years",
        about: "Dr. Rekha Bhat is an expert in laparoscopic hysterectomy, ovarian cyst removal, and endometriosis treatment. Her gentle approach makes patients feel comfortable discussing sensitive health issues.",
        available: true,
        fees: 650,
        address: { line1: "KMC Hospital, Attavar", line2: "Mangalore, Karnataka" },
        date: Date.now(),
        slots_booked: {}
    },

    // Dermatologists (4)
    {
        name: "Dr. Arun Malhotra",
        email: "arun.malhotra@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-young-doctor_1328-2231.jpg",
        speciality: "Dermatologist",
        degree: "MBBS, MD (Dermatology), FAAD",
        experience: "11 Years",
        about: "Dr. Arun Malhotra is a board-certified dermatologist specializing in acne treatment, hair loss solutions, and cosmetic procedures including laser treatments and chemical peels. He has trained in advanced dermatology in USA.",
        available: true,
        fees: 900,
        address: { line1: "Skin & Hair Clinic, Defence Colony", line2: "New Delhi" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Meera Nair",
        email: "meera.nair@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/female-doctor-hospital-with-stethoscope_23-2148827776.jpg",
        speciality: "Dermatologist",
        degree: "MBBS, DVD, DNB",
        experience: "8 Years",
        about: "Dr. Meera Nair specializes in treating skin allergies, eczema, psoriasis, and vitiligo. She combines traditional treatments with modern techniques for optimal results.",
        available: true,
        fees: 700,
        address: { line1: "Amrita Hospital, Ponekkara", line2: "Kochi, Kerala" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Sanjay Deshmukh",
        email: "sanjay.deshmukh@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/handsome-young-male-doctor-with-stethoscope-standing-against-blue-background_662251-337.jpg",
        speciality: "Dermatologist",
        degree: "MBBS, MD, FRCP",
        experience: "14 Years",
        about: "Dr. Sanjay Deshmukh is a leading dermatologist known for his expertise in skin cancer detection, hair transplantation, and anti-aging treatments. He has authored several research papers on dermatological conditions.",
        available: true,
        fees: 1000,
        address: { line1: "Ruby Hall Clinic, Pune Camp", line2: "Pune, Maharashtra" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Pooja Aggarwal",
        email: "pooja.aggarwal@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/pleased-young-female-doctor-wearing-medical-robe-stethoscope-around-neck-standing-with-closed-posture_409827-254.jpg",
        speciality: "Dermatologist",
        degree: "MBBS, MD (Skin & VD)",
        experience: "5 Years",
        about: "Dr. Pooja Aggarwal focuses on pediatric dermatology, fungal infections, and cosmetic dermatology. She provides personalized skincare routines and treatment plans for each patient.",
        available: true,
        fees: 600,
        address: { line1: "Medanta Hospital, Sector 38", line2: "Gurugram, Haryana" },
        date: Date.now(),
        slots_booked: {}
    },

    // Pediatricians (4)
    {
        name: "Dr. Rahul Saxena",
        email: "rahul.saxena@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/male-doctor-white-coat-with-stethoscope_144627-18516.jpg",
        speciality: "Pediatricians",
        degree: "MBBS, MD (Pediatrics), Fellowship in Neonatology",
        experience: "13 Years",
        about: "Dr. Rahul Saxena is a renowned pediatrician and neonatologist with expertise in premature baby care, childhood vaccinations, and developmental disorders. He has a gentle approach that puts children at ease.",
        available: true,
        fees: 700,
        address: { line1: "Rainbow Children's Hospital, Banjara Hills", line2: "Hyderabad, Telangana" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Sunita Joshi",
        email: "sunita.joshi@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-young-female-doctor_1328-2232.jpg",
        speciality: "Pediatricians",
        degree: "MBBS, DCH, IAP Fellowship",
        experience: "9 Years",
        about: "Dr. Sunita Joshi specializes in childhood asthma, allergies, and nutritional disorders. She believes in educating parents about child health and preventive care.",
        available: true,
        fees: 550,
        address: { line1: "Surya Mother & Child Hospital", line2: "Pune, Maharashtra" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Vikram Singh",
        email: "vikram.singh@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/doctor-smiling-with-stethoscope_1154-36.jpg",
        speciality: "Pediatricians",
        degree: "MBBS, MD, DM (Pediatric Neurology)",
        experience: "10 Years",
        about: "Dr. Vikram Singh is a pediatric neurologist treating epilepsy, autism spectrum disorders, and developmental delays in children. He uses evidence-based treatments combined with compassionate care.",
        available: true,
        fees: 800,
        address: { line1: "Fortis Memorial Research Institute", line2: "Gurugram, Haryana" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Lakshmi Iyer",
        email: "lakshmi.iyer@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/young-professional-female-doctor-with-stethoscope-hospital_169016-17758.jpg",
        speciality: "Pediatricians",
        degree: "MBBS, DNB (Pediatrics)",
        experience: "6 Years",
        about: "Dr. Lakshmi Iyer provides comprehensive pediatric care including growth monitoring, immunizations, and treatment of common childhood illnesses. She maintains a child-friendly clinic environment.",
        available: true,
        fees: 500,
        address: { line1: "Apollo Children's Hospital, Greams Road", line2: "Chennai, Tamil Nadu" },
        date: Date.now(),
        slots_booked: {}
    },

    // Neurologists (4)
    {
        name: "Dr. Prashanth Rao",
        email: "prashanth.rao@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-confident-male-doctor_171337-1584.jpg",
        speciality: "Neurologist",
        degree: "MBBS, MD, DM (Neurology)",
        experience: "16 Years",
        about: "Dr. Prashanth Rao is a leading neurologist with expertise in stroke management, epilepsy, movement disorders, and headache treatment. He has pioneered several neurological treatment protocols in India.",
        available: true,
        fees: 1200,
        address: { line1: "NIMHANS, Hosur Road", line2: "Bangalore, Karnataka" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Ananya Chatterjee",
        email: "ananya.chatterjee@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-smiling-young-woman-doctor-healthcare-medical-worker-pointing-finger-left-showing-clini_1258-88108.jpg",
        speciality: "Neurologist",
        degree: "MBBS, MD, DM (Neurology), FRCP",
        experience: "12 Years",
        about: "Dr. Ananya Chatterjee specializes in multiple sclerosis, Parkinson's disease, and neuro-rehabilitation. She combines medication with lifestyle modifications for comprehensive treatment.",
        available: true,
        fees: 1000,
        address: { line1: "AMRI Hospital, Salt Lake", line2: "Kolkata, West Bengal" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Mohan Krishnamurthy",
        email: "mohan.k@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-male-doctor_171337-5066.jpg",
        speciality: "Neurologist",
        degree: "MBBS, MD, DM, Fellowship (USA)",
        experience: "18 Years",
        about: "Dr. Mohan Krishnamurthy is an internationally trained neurologist with expertise in brain tumors, dementia, and neuromuscular disorders. He leads the neurology department and mentors young neurologists.",
        available: true,
        fees: 1500,
        address: { line1: "Christian Medical College, Vellore", line2: "Vellore, Tamil Nadu" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Nidhi Kapoor",
        email: "nidhi.kapoor@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/smiling-doctor-with-strethoscope-isolated-grey_651396-974.jpg",
        speciality: "Neurologist",
        degree: "MBBS, MD, DM (Neurology)",
        experience: "8 Years",
        about: "Dr. Nidhi Kapoor focuses on pediatric neurology and adult migraine management. She uses advanced diagnostic tools and personalized treatment approaches for each patient.",
        available: true,
        fees: 900,
        address: { line1: "Sir Ganga Ram Hospital, Rajinder Nagar", line2: "New Delhi" },
        date: Date.now(),
        slots_booked: {}
    },

    // Gastroenterologists (4)
    {
        name: "Dr. Arvind Mehta",
        email: "arvind.mehta@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-doctor_144627-39390.jpg",
        speciality: "Gastroenterologist",
        degree: "MBBS, MD, DM (Gastroenterology)",
        experience: "14 Years",
        about: "Dr. Arvind Mehta is an expert in liver diseases, inflammatory bowel disease, and advanced endoscopic procedures. He has performed over 10,000 endoscopies and colonoscopies.",
        available: true,
        fees: 1100,
        address: { line1: "Asian Institute of Gastroenterology", line2: "Hyderabad, Telangana" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Swati Kulkarni",
        email: "swati.kulkarni@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/front-view-doctor-work_23-2150165036.jpg",
        speciality: "Gastroenterologist",
        degree: "MBBS, MD, DNB (Gastro)",
        experience: "9 Years",
        about: "Dr. Swati Kulkarni specializes in GERD, peptic ulcers, and functional bowel disorders. She emphasizes dietary modifications and lifestyle changes along with medical treatment.",
        available: true,
        fees: 800,
        address: { line1: "Jupiter Hospital, Thane", line2: "Maharashtra" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Ramesh Naidu",
        email: "ramesh.naidu@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/doctor-standing-with-folder-stethoscope_1291-16.jpg",
        speciality: "Gastroenterologist",
        degree: "MBBS, MD, DM, FASGE",
        experience: "20 Years",
        about: "Dr. Ramesh Naidu is a senior gastroenterologist with expertise in hepatology, pancreatic diseases, and therapeutic ERCP. He has trained many gastroenterologists across the country.",
        available: true,
        fees: 1300,
        address: { line1: "Global Hospitals, Lakdi-ka-pul", line2: "Hyderabad, Telangana" },
        date: Date.now(),
        slots_booked: {}
    },
    {
        name: "Dr. Preeti Tandon",
        email: "preeti.tandon@prescripto.com",
        password: await bcrypt.hash("doctor123", 10),
        image: "https://img.freepik.com/free-photo/portrait-female-doctor-with-stethoscope_171337-5066.jpg",
        speciality: "Gastroenterologist",
        degree: "MBBS, MD (Medicine), DM (Gastro)",
        experience: "7 Years",
        about: "Dr. Preeti Tandon focuses on motility disorders, celiac disease, and nutrition in GI diseases. She provides comprehensive care from diagnosis to long-term management.",
        available: true,
        fees: 750,
        address: { line1: "BLK Super Speciality Hospital, Pusa Road", line2: "New Delhi" },
        date: Date.now(),
        slots_booked: {}
    },
];

// Sample user for testing
const testUser = {
    name: "Test User",
    email: "testuser@gmail.com",
    password: await bcrypt.hash("test1234", 10),
    image: "https://ui-avatars.com/api/?name=Test+User&background=5f6FFF&color=fff",
    address: { line1: "Sector 15, Noida", line2: "Uttar Pradesh" },
    gender: "Male",
    dob: "1990-05-15",
    phone: "9876543210",
};

// Clear and seed
console.log('Clearing existing data...');
await Doctor.deleteMany({});
await User.deleteMany({});

console.log('Inserting doctors...');
await Doctor.insertMany(doctors);
console.log(`✅ Inserted ${doctors.length} doctors`);

console.log('Inserting test user...');
await User.create(testUser);
console.log('✅ Created test user (testuser@gmail.com / test1234)');

// Stats
const stats = {
    'General physician': doctors.filter(d => d.speciality === 'General physician').length,
    'Gynecologist': doctors.filter(d => d.speciality === 'Gynecologist').length,
    'Dermatologist': doctors.filter(d => d.speciality === 'Dermatologist').length,
    'Pediatricians': doctors.filter(d => d.speciality === 'Pediatricians').length,
    'Neurologist': doctors.filter(d => d.speciality === 'Neurologist').length,
    'Gastroenterologist': doctors.filter(d => d.speciality === 'Gastroenterologist').length,
};

console.log('\n📊 Database Summary:');
console.log('-------------------');
Object.entries(stats).forEach(([specialty, count]) => {
    console.log(`  ${specialty}: ${count} doctors`);
});
console.log(`  Total: ${doctors.length} doctors`);

await mongoose.connection.close();
console.log('\n✅ Database seeded successfully!');
process.exit(0);
