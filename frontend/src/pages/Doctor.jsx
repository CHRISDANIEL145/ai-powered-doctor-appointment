import React, { useContext, useEffect, useState } from 'react';
import { AppContext } from '../context/AppContext';
import { useNavigate, useParams } from 'react-router-dom';

const Doctors = () => {
  const { speciality } = useParams();

  const [filterDoc, setFilterDoc] = useState([]);
  const [showFilter, setShowFilter] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const navigate = useNavigate();

  const { doctors, currencySymbol } = useContext(AppContext);

  const normalizeSpecialty = (urlSpecialty) => {
    if (!urlSpecialty) return null;
    const specialtyMap = {
      'general-physician': 'General physician',
      'gynecologist': 'Gynecologist',
      'dermatologist': 'Dermatologist',
      'pediatricians': 'Pediatricians',
      'neurologist': 'Neurologist',
      'gastroenterologist': 'Gastroenterologist'
    };
    const exactMatch = Object.values(specialtyMap).find(
      (s) => s.toLowerCase() === urlSpecialty.toLowerCase()
    );
    if (exactMatch) return exactMatch;
    return specialtyMap[urlSpecialty.toLowerCase()] || urlSpecialty;
  };

  useEffect(() => {
    let list = Array.isArray(doctors) ? doctors : [];
    if (speciality) {
      const normalizedSpecialty = normalizeSpecialty(speciality);
      list = list.filter(
        (doc) => String(doc.speciality || '').toLowerCase() === normalizedSpecialty.toLowerCase()
      );
    }
    if (verifiedOnly) {
      list = list.filter((doc) => doc.verificationStatus === 'verified');
    }
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (doc) =>
          String(doc.name || '').toLowerCase().includes(q) ||
          String(doc.speciality || '').toLowerCase().includes(q) ||
          String(doc.degree || '').toLowerCase().includes(q)
      );
    }
    setFilterDoc(list);
  }, [doctors, speciality, searchTerm, verifiedOnly]);

  const isSpecialtyActive = (spec) => {
    if (!speciality) return false;
    const normalized = normalizeSpecialty(speciality);
    return normalized.toLowerCase() === spec.toLowerCase();
  };

  return (
    <div>
      <div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3'>
        <p className='text-gray-600'>Browse through our clinic specialists.</p>
        <div className='flex flex-wrap items-center gap-3'>
          <input
            type='text'
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder='Search by name, specialty, degree...'
            aria-label='Search doctors'
            className='border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-64 outline-primary'
          />
          <label className='flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer'>
            <input
              type='checkbox'
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
            />
            <span>Verified only</span>
          </label>
        </div>
      </div>

      <div className='flex flex-col sm:flex-row items-start gap-5 mt-5'>
        <button
          onClick={() => setShowFilter(!showFilter)}
          className={`py-1 px-3 border rounded text-sm transition-all sm:hidden ${showFilter ? 'bg-primary text-white' : ''}`}
        >
          Filters
        </button>
        <div className={`flex-col gap-4 text-sm text-gray-600 ${showFilter ? 'flex' : 'hidden sm:flex'}`}>
          {[
            'General physician',
            'Gynecologist',
            'Dermatologist',
            'Pediatricians',
            'Neurologist',
            'Gastroenterologist'
          ].map((spec) => (
            <p
              key={spec}
              onClick={() => (isSpecialtyActive(spec) ? navigate('/doctors') : navigate(`/doctors/${spec}`))}
              className={`w-[94vw] sm:w-auto pl-3 py-1.5 pr-16 border border-gray-300 rounded transition-all cursor-pointer ${
                isSpecialtyActive(spec) ? 'bg-[#E2E5FF] text-black' : ''
              }`}
            >
              {spec}
            </p>
          ))}
        </div>

        <div className='w-full grid grid-cols-auto gap-4 gap-y-6'>
          {filterDoc.map((item, index) => (
            <div
              onClick={() => {
                navigate(`/appointment/${item._id}`);
                scrollTo(0, 0);
              }}
              className='border border-[#C9D8FF] rounded-xl overflow-hidden cursor-pointer hover:translate-y-[-10px] transition-all duration-500 bg-white'
              key={item._id || index}
            >
              <img className='bg-[#EAEFFF]' src={item.image} alt={item.name} />
              <div className='p-4'>
                <div className='flex items-center justify-between gap-2 text-xs'>
                  <div className={`flex items-center gap-1.5 ${item.available ? 'text-green-600' : 'text-gray-500'}`}>
                    <span className={`w-2 h-2 rounded-full ${item.available ? 'bg-green-500' : 'bg-gray-400'}`}></span>
                    <span>{item.available ? 'Available' : 'Not Available'}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      item.verificationStatus === 'verified'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {item.verificationStatus === 'verified' ? 'Verified' : 'Unverified'}
                  </span>
                </div>
                <p className='text-[#262626] text-lg font-medium mt-1'>{item.name}</p>
                <p className='text-[#5C5C5C] text-sm'>{item.speciality}</p>
                <div className='flex items-center justify-between text-xs text-gray-500 mt-2'>
                  <span>{item.degree ? `${item.degree} · ` : ''}{item.experience}</span>
                  {item.fees !== undefined && (
                    <span className='font-medium text-gray-700'>{currencySymbol}{item.fees}</span>
                  )}
                </div>
              </div>
            </div>
          ))}
          {filterDoc.length === 0 && (
            <div className='col-span-full py-12 text-center text-sm text-gray-500 border border-dashed rounded-xl'>
              No doctors match your current filter criteria.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Doctors;
