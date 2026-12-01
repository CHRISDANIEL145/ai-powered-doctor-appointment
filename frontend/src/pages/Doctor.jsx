import React, { useContext, useEffect, useState } from 'react'
import { AppContext } from '../context/AppContext'
import { useNavigate, useParams } from 'react-router-dom'

const Doctors = () => {

  const { speciality } = useParams()

  const [filterDoc, setFilterDoc] = useState([])
  const [showFilter, setShowFilter] = useState(false)
  const navigate = useNavigate();

  const { doctors } = useContext(AppContext)

  // Normalize specialty from URL to match database format
  const normalizeSpecialty = (urlSpecialty) => {
    if (!urlSpecialty) return null;

    // Map URL format to database format
    const specialtyMap = {
      'general-physician': 'General physician',
      'gynecologist': 'Gynecologist',
      'dermatologist': 'Dermatologist',
      'pediatricians': 'Pediatricians',
      'neurologist': 'Neurologist',
      'gastroenterologist': 'Gastroenterologist'
    };

    // Check exact match first (for original URLs like /doctors/Gynecologist)
    const exactMatch = Object.values(specialtyMap).find(
      s => s.toLowerCase() === urlSpecialty.toLowerCase()
    );
    if (exactMatch) return exactMatch;

    // Check hyphenated format
    return specialtyMap[urlSpecialty.toLowerCase()] || urlSpecialty;
  };

  const applyFilter = () => {
    if (speciality) {
      const normalizedSpecialty = normalizeSpecialty(speciality);
      setFilterDoc(doctors.filter(doc =>
        doc.speciality.toLowerCase() === normalizedSpecialty.toLowerCase()
      ))
    } else {
      setFilterDoc(doctors)
    }
  }

  useEffect(() => {
    applyFilter()
  }, [doctors, speciality])

  // Check if current specialty matches (case-insensitive)
  const isSpecialtyActive = (spec) => {
    if (!speciality) return false;
    const normalized = normalizeSpecialty(speciality);
    return normalized.toLowerCase() === spec.toLowerCase();
  };

  return (
    <div>
      <p className='text-gray-600'>Browse through the doctors specialist.</p>
      <div className='flex flex-col sm:flex-row items-start gap-5 mt-5'>
        <button onClick={() => setShowFilter(!showFilter)} className={`py-1 px-3 border rounded text-sm  transition-all sm:hidden ${showFilter ? 'bg-primary text-white' : ''}`}>Filters</button>
        <div className={`flex-col gap-4 text-sm text-gray-600 ${showFilter ? 'flex' : 'hidden sm:flex'}`}>
          <p onClick={() => isSpecialtyActive('General physician') ? navigate('/doctors') : navigate('/doctors/General physician')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('General physician') ? 'bg-[#E2E5FF] text-black ' : ''}`}>General physician</p>
          <p onClick={() => isSpecialtyActive('Gynecologist') ? navigate('/doctors') : navigate('/doctors/Gynecologist')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('Gynecologist') ? 'bg-[#E2E5FF] text-black ' : ''}`}>Gynecologist</p>
          <p onClick={() => isSpecialtyActive('Dermatologist') ? navigate('/doctors') : navigate('/doctors/Dermatologist')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('Dermatologist') ? 'bg-[#E2E5FF] text-black ' : ''}`}>Dermatologist</p>
          <p onClick={() => isSpecialtyActive('Pediatricians') ? navigate('/doctors') : navigate('/doctors/Pediatricians')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('Pediatricians') ? 'bg-[#E2E5FF] text-black ' : ''}`}>Pediatricians</p>
          <p onClick={() => isSpecialtyActive('Neurologist') ? navigate('/doctors') : navigate('/doctors/Neurologist')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('Neurologist') ? 'bg-[#E2E5FF] text-black ' : ''}`}>Neurologist</p>
          <p onClick={() => isSpecialtyActive('Gastroenterologist') ? navigate('/doctors') : navigate('/doctors/Gastroenterologist')} className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${isSpecialtyActive('Gastroenterologist') ? 'bg-[#E2E5FF] text-black ' : ''}`}>Gastroenterologist</p>
        </div>
        <div className='w-full grid grid-cols-auto gap-4 gap-y-6'>
          {filterDoc.map((item, index) => (
            <div onClick={() => { navigate(`/appointment/${item._id}`); scrollTo(0, 0) }} className='border border-[#C9D8FF] rounded-xl overflow-hidden cursor-pointer hover:translate-y-[-10px] transition-all duration-500' key={index}>
              <img className='bg-[#EAEFFF]' src={item.image} alt="" />
              <div className='p-4'>
                <div className={`flex items-center gap-2 text-sm text-center ${item.available ? 'text-green-500' : "text-gray-500"}`}>
                  <p className={`w-2 h-2 rounded-full ${item.available ? 'bg-green-500' : "bg-gray-500"}`}></p><p>{item.available ? 'Available' : "Not Available"}</p>
                </div>
                <p className='text-[#262626] text-lg font-medium'>{item.name}</p>
                <p className='text-[#5C5C5C] text-sm'>{item.speciality}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default Doctors